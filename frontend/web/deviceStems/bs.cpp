// Original inference kernel for OpenStudio's pinned six-output checkpoint.
// One worker owns a single instance. Channel-last storage, one axis at a
// time. Only one transformer's weights need to be resident at once.
#include <cmath>
#include <cstring>
#include <wasm_simd128.h>

namespace {
constexpr int maxTime=345, bands=62, dim=256, head=64, width=512;
alignas(16) float params[2*1024*1024];
alignas(16) float tokens[bands][maxTime][dim];
// Work rows are reused by the analysis, transformer and output stages.
float x[maxTime*dim], normal[maxTime*516], qkv[maxTime*3*width];
float hidden[maxTime*1024], mixed[maxTime*width], gates[maxTime*8];
float io[maxTime*516], mask[maxTime*1032], score[maxTime], phase[maxTime*64];
float* next;
float* take(int n) { auto p=next; next+=n; return p; }
float sigmoid(float v) { return 1.f/(1.f+std::exp(-v)); }

// Pack a 16-column strip so each SIMD lane accumulates a different output.
// The last band has 129 bins, so partial output strips are significant.
struct Linear {
    int k,n;
    float *w,*b;
    Linear(int input,int output,bool bias=true) : k(input), n(output),
        w(take(k*n)), b(bias ? take(n) : nullptr) {}
    void apply(const float* in,float* out,int rows,bool add=false) const {
        alignas(16) float strip[1024*16];
        for(int c=0;c<n;c+=16) {
            int cols=n-c<16?n-c:16;
            for(int i=0;i<k;i++)
                for(int j=0;j<16;j++) strip[16*i+j]=j<cols?w[(c+j)*k+i]:0.f;
            for(int r=0;r<rows;r+=4) {
                v128_t accum[4][4]={};
                for(int i=0;i<k;i++) {
                    v128_t coeff[4];
                    for(int j=0;j<4;j++) coeff[j]=wasm_v128_load(strip+16*i+4*j);
                    #pragma clang loop unroll(full)
                    for(int a=0;a<4;a++) {
                        auto scalar=wasm_f32x4_splat(in[((r+a<rows)?r+a:r)*k+i]);
                        #pragma clang loop unroll(full)
                        for(int j=0;j<4;j++)
                            accum[a][j]=wasm_f32x4_add(accum[a][j],wasm_f32x4_mul(coeff[j],scalar));
                    }
                }
                for(int a=0;a<4 && r+a<rows;a++) {
                    float vals[16];
                    for(int j=0;j<4;j++) wasm_v128_store(vals+4*j,accum[a][j]);
                    for(int j=0;j<cols;j++) {
                        auto &v=out[(r+a)*n+c+j];
                        v=vals[j]+(b?b[c+j]:0.f)+(add?v:0.f);
                    }
                }
            }
        }
    }
};
void rms(const float* in,float* out,const float* gamma,int rows,int size) {
    for(int r=0;r<rows;r++,in+=size,out+=size) {
        float power=0;
        for(int j=0;j<size;j++) power+=in[j]*in[j];
        const float s=std::sqrt(float(size))/std::fmax(1e-12f,std::sqrt(power));
        for(int j=0;j<size;j++) out[j]=s*in[j]*gamma[j];
    }
}

void attention(int rows) {
    for(int t=0;t<rows;t++) for(int h=0;h<16;h++) {
        float* v=qkv+t*3*width+h*head;
        for(int p=0;p<head;p+=2) {
            float a=v[p], b=v[p+1], c=phase[t*head+p], s=phase[t*head+p+1];
            v[p]=a*c-b*s;
            v[p+1]=b*c+a*s;
        }
    }
    for(int t=0;t<rows;t++) for(int h=0;h<8;h++) {
        float* query=qkv+t*3*width+h*head;
        float* out=mixed+t*width+h*head;
        float largest=-INFINITY;
        for(int j=0;j<rows;j++) {
            float* key=qkv+j*3*width+width+h*head;
            v128_t sum={};
            for(int i=0;i<head;i+=4)
                sum=wasm_f32x4_add(sum,wasm_f32x4_mul(wasm_v128_load(query+i),wasm_v128_load(key+i)));
            score[j]=(wasm_f32x4_extract_lane(sum,0)+wasm_f32x4_extract_lane(sum,1)
                     +wasm_f32x4_extract_lane(sum,2)+wasm_f32x4_extract_lane(sum,3))*.125f;
            largest=std::fmax(largest,score[j]);
        }
        std::memset(out,0,head*sizeof(float));
        float mass=0;
        for(int j=0;j<rows;j++) {
            float* value=qkv+j*3*width+2*width+h*head;
            float prob=std::exp(score[j]-largest);
            mass+=prob;
            for(int i=0;i<head;i++) out[i]+=prob*value[i];
        }
        const float s=sigmoid(gates[t*8+h])/mass;
        for(int i=0;i<head;i++) out[i]*=s;
    }
}
}

extern "C" {
float* weights() {return params;}
float* spectra() {return io;}
void encode(int band,int features,int time) {
    next=params;
    rms(io,normal,take(features),time,features);
    Linear(features,dim).apply(normal,tokens[band][0],time);
}
void axis(int time,int frequency) {
    next=params;
    auto omega=take(32), gamma=take(dim);
    Linear project(dim,3*width,false), gate(dim,8), combine(width,dim,false);
    auto ff=take(dim);
    Linear up(dim,1024), down(1024,dim);
    int rows=frequency?bands:time;
    for(int i=0;i<rows;i++) for(int j=0;j<32;j++) {
        phase[i*64+2*j]=std::cos(i*omega[j]);
        phase[i*64+2*j+1]=std::sin(i*omega[j]);
    }
    for(int batch=0;batch<(frequency?time:bands);batch++) {
        auto token=[&](int r){return frequency?tokens[r][batch]:tokens[batch][r];};
        for(int r=0;r<rows;r++) std::memcpy(x+r*dim,token(r),sizeof(float)*dim);
        rms(x,normal,gamma,rows,dim);
        project.apply(normal,qkv,rows);
        gate.apply(normal,gates,rows);
        attention(rows);
        combine.apply(mixed,x,rows,true);
        rms(x,normal,ff,rows,dim);
        up.apply(normal,hidden,rows);
        for(int i=0;i<rows*1024;i++) hidden[i]*=.5f*(1.f+std::erf(hidden[i]*.7071067812f));
        down.apply(hidden,x,rows,true);
        for(int r=0;r<rows;r++) std::memcpy(token(r),x+r*dim,sizeof(float)*dim);
    }
}
void finish(int time) {
    for(int b=0;b<bands;b++) rms(tokens[b][0],tokens[b][0],params,time,dim);
}
void decode(int band,int features,int time) {
    next=params;
    Linear(dim,1024).apply(tokens[band][0],hidden,time);
    for(int i=0;i<time*1024;i++) hidden[i]=std::tanh(hidden[i]);
    Linear(1024,features*2).apply(hidden,mask,time);
    for(int t=0;t<time;t++) for(int i=0;i<features;i++) {
        int a=t*features*2+i;
        io[t*features+i]=mask[a]*sigmoid(mask[a+features]);
    }
}
}

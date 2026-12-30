// Standalone synthetic reference for check_finish.mjs. No audio device or project.
#include "../../Source/StudioFinish.h"
#include "../../Source/BuiltInPeakReconstruction.h"
#include <iostream>
#include <limits>

// Independent of host routing. Exercise dry identity, seeks that must discard
// the delay bank, partition invariance and finite output at every test rate.
template<class Sample> bool checkRate(const StudioFinishControl::Params& parameters, int rate) {
    StudioFinish single, partitioned;
    const int length=rate+59;
    std::vector<Sample> left(length),right(length);
    for (int i=0; i<length; ++i) {
        left[i]=static_cast<Sample>(.8*std::sin(.013*i));
        right[i]=static_cast<Sample>(i%113==0 ? 1.45 : -.51*std::cos(.015*i));
    }
    auto a=left,b=right;
    single.process(a.data(),b.data(),length,rate,0);
    if (a!=left || b!=right) return false;
    single.p=partitioned.p=parameters;
    single.process(a.data(),b.data(),length,rate,0);
    for (int offset=0; offset<length; offset+=137)
        partitioned.process(left.data()+offset,right.data()+offset,std::min(137,length-offset),rate,offset);
    if (a!=left || b!=right) return false;
    for (int i=0; i<length; ++i)
        if (!std::isfinite(a[i]) || !std::isfinite(b[i]) ||
            std::abs(a[i])>.89001 || std::abs(b[i])>.89001) return false;
    std::fill(a.begin(),a.end(),Sample{});
    std::fill(b.begin(),b.end(),Sample{});
    single.process(a.data(),b.data(),length,rate,0);
    for (int i=0; i<length; ++i)
        if (a[i]!=Sample{} || b[i]!=Sample{}) return false;
    return true;
}

int main(){
    StudioFinishControl params;
    StudioFinishControl::Params row {};
    row[0]=std::numeric_limits<float>::quiet_NaN();
    if(params.publish(row))return 1;
    BuiltInPeakReconstruction peaks;
    float reconstructed=0;
    for(int i=0;i<4096;i++){
        const auto v=static_cast<float>(std::sin(3.141592653589793*(.25+i*.5)));
        const auto peak=peaks.push(v,v);
        if(i>100)reconstructed=std::max(peak,reconstructed);
    }
    if(std::abs(1-reconstructed)>.001)return 2;
    while(std::cin>>row[0]){
        for(size_t i=1;i<row.size();i++)if(!(std::cin>>row[i]))return 3;
        if(!params.publish(row))return 4;
        for (int rate : {8000,44100,48000,96000,192000}) {
            if (!checkRate<float>(row,rate) || !checkRate<double>(row,rate)) {
                std::cerr << "Invalid sample geometry, reset or output at " << rate << "\n";
                return 6;
            }
        }
        StudioFinish engine;
        if(!params.read(engine.p))return 5;
        constexpr int length=96000;
        std::vector<float> left(length),right(length);
        for(int i=0;i<length;i++){
            left[i]=static_cast<float>(.33*std::sin(.103*i)+.36*std::cos(.021*i));
            right[i]=static_cast<float>(.58*std::sin(.045*i));
        }
        for(int start=0;start<length;start+=173)
            engine.process(left.data()+start,right.data()+start,std::min(173,length-start),48000,start);
        std::cout.write(reinterpret_cast<const char*>(left.data()),sizeof(float)*length);
        std::cout.write(reinterpret_cast<const char*>(right.data()),sizeof(float)*length);
    }
}

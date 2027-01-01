// Fixed-shape CPU inference for Spotify Basic Pitch NMP, v0.4.0.
// Only the exact pinned ONNX file is accepted by the worker. This is not an
// ONNX interpreter. Each operation below corresponds to that single graph.
#include <algorithm>
#include <cmath>
#include <cstring>

namespace {
constexpr int samples = 43844, frames = 172, bands = 309, pitches = 88;
constexpr int bins = pitches * 3;
unsigned char model[230444];
float window[samples], half[samples / 2], padded[samples + 256];
float spectrum[frames][bands];
float harmonic[8 * frames * bins], filtered[8 * frames * bins], contour[frames * bins];
float latent[32 * frames * pitches], joined[33 * frames * pitches], attacks[frames * pitches];

// TensorProto.raw_data offsets in the verified file. Copy to aligned f32
// buffers once because protobuf payloads need not be 4-byte aligned.
template<int Offset, int Count> struct Tensor {
    float values[Count];
    void load() {
        static_assert(Offset + sizeof(values) <= sizeof(model));
        std::memcpy(values, model + Offset, sizeof(values));
    }
};
Tensor<94028,256> decimator;
Tensor<155636,36*256> imaginary;
Tensor<192573,36*256> real;
Tensor<85141,bands> scale;
Tensor<125993,32*8*5*5> onset1;
Tensor<84002,32> onsetBias1;
Tensor<95091,8*8*3*39> contour1;
Tensor<84455,8> contourBias1;
Tensor<125117,8*5*5> contour2;
Tensor<86948,1> contourBias2;
Tensor<87718,32*7*7> note1;
Tensor<86715,32> noteBias1;
Tensor<151630,32*7*3> note2;
Tensor<86620,1> noteBias2;
Tensor<154408,33*3*3> onset2;
Tensor<86527,1> onsetBias2;

float dot(const float* a, const float* b) {
    float sum = 0;
    for (int i = 0; i < 256; ++i) sum += a[i] * b[i];
    return sum;
}

// Nodes 0–212. A pair of real and imaginary 256-tap filters at nine octaves,
// then log-power normalization. Only the lowest 15 bins are discarded.
void constantQ() {
    float low = 1e30f, high = -1e30f;
    const float* signal = window;
    for (int octave = 8, size = samples; octave >= 0; --octave, size /= 2) {
        std::memcpy(padded + 128, signal, size * sizeof(float));
        for (int i = 0; i < 128; ++i) {
            padded[127 - i] = signal[1 + i];
            padded[128 + size + i] = signal[size - 2 - i];
        }
        for (int t = 0; t < frames; ++t) {
            const float* row = padded + (t << octave);
            for (int filter = 0; filter < 36; ++filter) {
                const int band = octave * 36 + filter - 15;
                if (band < 0) continue;
                const float re = dot(row, real.values + filter * 256) * scale.values[band];
                const float im = dot(row, imaginary.values + filter * 256) * scale.values[band];
                const float magnitude = std::sqrt(re * re + im * im);
                const float db = std::log(magnitude * magnitude + 1.e-10f) * .4342944622039795f * 10.f;
                spectrum[t][band] = db;
                low = std::min(low, db);
                high = std::max(high, db);
            }
        }
        if (octave == 0) break;
        // Decimation uses zero padding of 127 samples rather than reflection.
        std::fill_n(padded, 128, 0.f);
        std::fill_n(padded + 128 + size, 128, 0.f);
        for (int i = 0; i < size / 2; ++i)
            half[i] = dot(padded + 1 + i * 2, decimator.values);
        signal = half;
    }
    for (auto& row : spectrum) for (float& value : row) {
        const float normalized = high == low ? 0.f : (value - low) / (high - low);
        value = normalized * 2.480741024017334f - .8769183158874512f;
    }
}

// Nodes 213–229. Shift the same spectrum by the fixed harmonic offsets
// from Slice and Pad, then concatenate as eight channel-first maps.
void harmonics() {
    constexpr int shift[] = { -36, 0, 36, 57, 72, 84, 93, 101 };
    for (int c = 0; c < 8; ++c) for (int t = 0; t < frames; ++t)
        for (int j = 0; j < bins; ++j) {
            const int k = j + shift[c];
            harmonic[(c * frames + t) * bins + j] = k >= 0 && k < bands ? spectrum[t][k] : 0.f;
        }
}

// NCHW convolution with SAME padding. Out-of-bounds rows and columns are
// zeros. Accumulate across contiguous output columns to allow SIMD lanes.
template<int Inputs, int Outputs, int Rows, int Cols, int Width, int Stride, bool Sigmoid>
void layer(const float* input, const float* weights, const float* bias, float* __restrict output) {
    constexpr int width = Width / Stride, pad = (Cols - Stride) / 2;
    for (int out = 0; out < Outputs; ++out) for (int t = 0; t < frames; ++t) {
        float* row = output + (out * frames + t) * width;
        std::fill_n(row, width, bias[out]);
        for (int in = 0; in < Inputs; ++in) for (int r = 0; r < Rows; ++r) {
            const int y = t + r - Rows / 2;
            if (y < 0 || y >= frames) continue;
            const float* src = input + (in * frames + y) * Width;
            const float* filter = weights + ((out * Inputs + in) * Rows + r) * Cols;
            for (int c = 0; c < Cols; ++c) {
                const int x = c - pad;
                const int begin = std::max(0, (-x + Stride - 1) / Stride);
                const int end = std::min(width, (Width - x + Stride - 1) / Stride);
                for (int i = begin; i < end; ++i)
                    row[i] += filter[c] * src[i * Stride + x];
            }
        }
        for (int i = 0; i < width; ++i)
            row[i] = Sigmoid ? 1.f / (1.f + std::exp(-row[i])) : std::max(0.f, row[i]);
    }
}
}

extern "C" unsigned char* modelData() { return model; }
extern "C" float* waveform() { return window; }
extern "C" const float* notes() { return joined; }
extern "C" const float* onsets() { return attacks; }

extern "C" void prepare() {
    decimator.load(); real.load(); imaginary.load(); scale.load();
    onset1.load(); onsetBias1.load(); onset2.load(); onsetBias2.load();
    contour1.load(); contourBias1.load(); contour2.load(); contourBias2.load();
    note1.load(); noteBias1.load(); note2.load(); noteBias2.load();
}

// Nodes 230–247. The contour output is also the input of the note head.
// The onset head consumes the note probabilities and its own 32 channels.
extern "C" void infer() {
    constantQ();
    harmonics();
    layer<8,8,3,39,bins,1,false>(harmonic, contour1.values, contourBias1.values, filtered);
    layer<8,1,5,5,bins,1,true>(filtered, contour2.values, contourBias2.values, contour);
    layer<1,32,7,7,bins,3,false>(contour, note1.values, noteBias1.values, latent);
    layer<32,1,7,3,pitches,1,true>(latent, note2.values, noteBias2.values, joined);
    layer<8,32,5,5,bins,3,false>(harmonic, onset1.values, onsetBias1.values, joined + frames * pitches);
    layer<33,1,3,3,pitches,1,true>(joined, onset2.values, onsetBias2.values, attacks);
}

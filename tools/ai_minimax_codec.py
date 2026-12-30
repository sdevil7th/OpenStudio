"""Exact 12-bit common-case BF16 storage for mapped MiniMax projections.

Only integer operations touch the bits. Subtract a fixed exponent bias,
retain the sign and low eleven bits, and store any omitted high bits in
an indexed exception list. No external compiler, runtime download or DLL
search path is needed. Use only with the pinned Windows CUDA worker.
"""
from __future__ import annotations

import ctypes as C
from pathlib import Path

_KERNELS = r"""
extern "C" __global__ void pack(const unsigned short *src, unsigned *dst, unsigned n) {
    unsigned i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i >= n / 4) return;
    unsigned lo = 0, hi = 0;
    unsigned *extra = dst + n * 3 / 8;
    #pragma unroll
    for (unsigned j = 0; j < 4; ++j) {
        unsigned pos = 4*i+j;
        unsigned x = (unsigned(src[pos]) - (109u << 7)) & 65535u;
        lo |= (x & 255) << (8*j);
        hi |= (((x >> 8) & 7) | ((x >> 12) & 8)) << (4*j);
        unsigned missing = (x >> 11) & 15;
        if (missing) {
            unsigned index = atomicAdd(extra, 1u);
            if (index < n / 128) extra[1+index] = (pos << 4) | missing;
        }
    }
    dst[i] = lo;
    reinterpret_cast<unsigned short *>(dst + n/4)[i] = hi;
}

extern "C" __global__ void unpack(const unsigned *src, unsigned long long *dst, unsigned n) {
    unsigned i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i >= n / 4) return;
    unsigned lo = src[i];
    unsigned hi = reinterpret_cast<const unsigned short *>(src + n/4)[i];
    unsigned long long result = 0;
    #pragma unroll
    for (int j=0; j<4; ++j) {
        unsigned bits = (lo & 255) | ((hi & 7) << 8) | ((hi & 8) << 12);
        result |= ((bits + (109u << 7)) & 65535ull) << (16*j);
        lo >>= 8;
        hi >>= 4;
    }
    dst[i] = result;
}

extern "C" __global__ void restore(const unsigned *src, unsigned short *dst, unsigned n) {
    unsigned i = blockIdx.x * blockDim.x + threadIdx.x;
    const unsigned *extra = src + n * 3 / 8;
    if (i >= n/128 || i >= *extra) return;
    unsigned record = extra[1+i];
    if ((record >> 4) < n) dst[record >> 4] += (record & 15) << 11;
}
"""


def packed_bytes(numel):
    if not 256 <= numel <= 2**28 or numel % 256:
        raise ValueError("Invalid MiniMax projection length.")
    # byte plane, nibble plane, exception count and bounded exception records.
    return ((numel * 3 // 2 + 4 * (1 + numel // 128) + 255) // 256) * 256


def _check(status):
    if status:
        raise RuntimeError(f"MiniMax CUDA codec error {status}")


class ProjectionCodec:
    def __init__(self, device):
        import torch
        self.device = torch.device(device)
        if self.device.type != "cuda" or self.device.index is None:
            raise ValueError("Expected an indexed CUDA device.")
        self.driver = C.WinDLL("nvcuda.dll", winmode=0x800)
        dll = Path(torch.__file__).parent / "lib" / "nvrtc64_120_0.dll"
        compiler = C.WinDLL(str(dll))
        self.module = C.c_void_p()
        program = C.c_void_p()
        _check(compiler.nvrtcCreateProgram(C.byref(program), _KERNELS.encode(), b"minimax.cu", 0, None, None))
        try:
            major, minor = torch.cuda.get_device_capability(device)
            options = (C.c_char_p * 1)(f"--gpu-architecture=compute_{major}{minor}".encode())
            _check(compiler.nvrtcCompileProgram(program, len(options), options))
            size = C.c_size_t()
            _check(compiler.nvrtcGetPTXSize(program, C.byref(size)))
            ptx = C.create_string_buffer(size.value)
            _check(compiler.nvrtcGetPTX(program, ptx))
        finally:
            compiler.nvrtcDestroyProgram(C.byref(program))
        with torch.cuda.device(self.device):
            torch.cuda.current_stream(self.device)
            _check(self.driver.cuModuleLoadData(C.byref(self.module), ptx))
            self.functions = {}
            try:
                for name in ("pack", "unpack", "restore"):
                    function = C.c_void_p()
                    _check(self.driver.cuModuleGetFunction(C.byref(function), self.module, name.encode()))
                    self.functions[name] = function
            except BaseException:
                self.close()
                raise

    def _apply(self, matrix, storage, *, encode):
        import torch
        n = matrix.numel()
        if (matrix.dtype != torch.bfloat16 or storage.dtype != torch.uint8
                or not matrix.is_contiguous() or not storage.is_contiguous()
                or matrix.device != self.device or storage.device != self.device
                or matrix.data_ptr() % 8 or storage.data_ptr() % 4 or storage.numel() != packed_bytes(n)):
            raise ValueError("Unexpected MiniMax codec buffers.")
        if encode:
            storage[n*3//2:n*3//2+4].zero_()
        raw, packed, count = C.c_void_p(matrix.data_ptr()), C.c_void_p(storage.data_ptr()), C.c_uint(n)
        src, dst = (raw, packed) if encode else (packed, raw)
        args = (C.c_void_p * 3)(C.addressof(src), C.addressof(dst), C.addressof(count))
        stream = C.c_void_p(torch.cuda.current_stream(self.device).cuda_stream)
        for op in (("pack",) if encode else ("unpack", "restore")):
            threads = n // (128 if op == "restore" else 4)
            _check(self.driver.cuLaunchKernel(self.functions[op], (threads + 255)//256, 1, 1,
                                              256, 1, 1, 0, stream, args, None))

    def encode(self, matrix, storage):
        import torch
        n = matrix.numel()
        self._apply(matrix, storage, encode=True)
        count = storage[n*3//2:n*3//2+4].view(torch.int32)
        return count.item() <= n // 128

    def decode(self, storage, matrix):
        self._apply(matrix, storage, encode=False)

    def close(self):
        if self.module.value:
            _check(self.driver.cuModuleUnload(self.module))
            self.module = C.c_void_p()
            self.functions.clear()

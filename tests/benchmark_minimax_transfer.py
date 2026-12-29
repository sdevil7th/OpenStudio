"""Non-shipping comparisons for the MiniMax Original transfer policy.

Pass --strategy previous, matrix, hybrid or packed ahead of the usual
qualify_generation_worker arguments. Hybrid changes arithmetic and failed
sample parity. Never install this test entry point as an app worker.
"""
import argparse
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))


def worker():
    import ai_minimax_transfer as transfer
    import stable_audio3_generate
    from ai_minimax_transfer import MatrixStage

    class Unpacked(MatrixStage):
        def open_codec(self, device):
            return None

    class Hybrid(Unpacked):
        # Keep attention and norms on the GPU. The suffix computes BF16 linear
        # projections against the original CPU views and returns activations.
        def stage_linear(self, module, packed=None):
            device = self.owner.device
            def before(_module, args):
                return (args[0].cpu(),)

            def after(_module, args, output):
                self.stats["activationUploadBytes"] = self.stats.get("activationUploadBytes", 0) + output.nbytes
                return output.to(device)

            self.handles.append(module.register_forward_pre_hook(before))
            self.handles.append(module.register_forward_hook(after))

    strategy = os.environ["OPENSTUDIO_BENCHMARK_STRATEGY"]
    if strategy == "previous":
        transfer.projection_groups = lambda blocks: None
    elif strategy == "matrix":
        transfer.MatrixStage = Unpacked
    elif strategy == "hybrid":
        transfer.MatrixStage = Hybrid
    return stable_audio3_generate.main()


def main():
    if "--worker" in sys.argv:
        return worker()
    import qualify_generation_worker
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--strategy", required=True, choices=["previous", "matrix", "hybrid", "packed"])
    args, extra = parser.parse_known_args()
    sys.argv[1:] = extra
    os.environ["OPENSTUDIO_BENCHMARK_STRATEGY"] = args.strategy
    return qualify_generation_worker.main(worker_script=Path(__file__).resolve())


if __name__ == "__main__":
    raise SystemExit(main())

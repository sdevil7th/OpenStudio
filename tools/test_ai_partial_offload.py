"""Real Torch/Accelerate hook lifecycle tests; CPU parity plus optional CUDA."""
import types
import importlib.util
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch
import torch
from ai_execution_policy import ResidencyPlan
from ai_partial_offload import PartialStagePlacement, Int8StagePlacement


class Module(torch.nn.Module):
    @property
    def device(self):
        return next(self.parameters()).device

    def __init__(self):
        super().__init__()
        self.linear = torch.nn.Linear(4, 4)

    def forward(self, x):
        return self.linear(x)


class PlacementTests(unittest.TestCase):
    def test_audio_vocabulary_requires_reviewed_encoder_and_untied_tables(self):
        from ai_partial_offload import minimax_vocab_savings
        import hashlib
        import sys
        module = types.SimpleNamespace(encoders=types.SimpleNamespace(__file__=__file__))
        # Restore only our stub. Restoring the entire module cache can unload
        # PyTorch extensions imported lazily here and register them twice.
        name = "diffusers.modular_pipelines.minimax_music3"
        if name in sys.modules:
            self.addCleanup(sys.modules.__setitem__, name, sys.modules[name])
        else:
            self.addCleanup(sys.modules.pop, name, None)
        sys.modules[name] = module
        # Simulate the table sizes without allocating the multi-GB checkpoint.
        embed = torch.nn.Embedding(200000, 4096, device="meta")
        head = torch.nn.Linear(4096, 200000, bias=False, device="meta")
        for module in (embed, head):
            module.weight = torch.nn.Parameter(torch.zeros(1, dtype=torch.bfloat16).expand(200000, 4096),
                                               requires_grad=False)
        lm = types.SimpleNamespace(model=types.SimpleNamespace(embed_tokens=embed), lm_head=head)
        digest = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
        with patch("ai_partial_offload._ENCODER_SHA256", "unreviewed"):
            self.assertEqual(minimax_vocab_savings(lm), 0)
        with patch("ai_partial_offload._ENCODER_SHA256", digest):
            self.assertEqual(minimax_vocab_savings(lm), 3140485120)
            head.weight = embed.weight
            self.assertEqual(minimax_vocab_savings(lm), 0)

    def test_audio_vocabulary_preserves_indices_logits_and_restores_after_failure(self):
        lm = Module()
        lm.model = torch.nn.Module()
        lm.model.embed_tokens = embed = torch.nn.Embedding(32, 4)
        lm.model.layers = torch.nn.ModuleList([Module()])
        lm.lm_head = head = torch.nn.Linear(4, 32, bias=False)
        pipe = types.SimpleNamespace(language_model=lm, **{name: Module() for name in
            ("rvq_depth_decoder", "condition_encoder", "transformer", "vocoder")})
        plan = ResidencyPlan(0, 0, 0, 0, 0, False, "fits", (64 - 8) * 4 * 4)
        owner = PartialStagePlacement(pipe, plan, "cpu")
        self.addCleanup(owner.close)
        ids = torch.tensor([[0, 11], [16, 31]])
        with torch.inference_mode(), patch("ai_partial_offload._AUDIO_ROWS", (10, 18)):
            expected = head(embed(ids))
            for _ in range(2):
                owner.activate("ar")
                self.assertEqual(lm.lm_head.weight.shape, (8, 4))
                result = lm.lm_head(lm.model.embed_tokens(ids))
                self.assertEqual(result.shape, expected.shape)
                torch.testing.assert_close(result[..., 10:18], expected[..., 10:18])
                self.assertTrue(torch.isneginf(result[..., :10]).all())
                self.assertTrue(torch.isneginf(result[..., 18:]).all())
                owner.activate("transformer")
                self.assertIs(lm.model.embed_tokens, embed)
                self.assertIs(lm.lm_head, head)
            with patch.object(owner, "_move", side_effect=RuntimeError("allocation failed")):
                with self.assertRaisesRegex(RuntimeError, "allocation failed"):
                    owner.activate("ar")
            owner.release()
            self.assertIs(lm.model.embed_tokens, embed)
            self.assertIs(lm.lm_head, head)

    def test_vocab_budget_retains_more_blocks_without_reducing_reserve(self):
        from ai_execution_policy import GIB, plan_residency
        settings = dict(budget=3 * GIB + 650, block_bytes=[100] * 6, fixed_bytes=300,
                        peer_bytes=30, kv_bytes=20, available_ram=8 * GIB)
        full = plan_residency(**settings)
        compact = plan_residency(**settings, vocab_savings_bytes=200)
        self.assertEqual((full.resident_blocks, compact.resident_blocks), (1, 3))
        self.assertEqual(full.resident_bytes, compact.resident_bytes)
        self.assertEqual(full.reserve_bytes, compact.reserve_bytes)
        with self.assertRaises(ValueError):
            plan_residency(**settings, vocab_savings_bytes=301)

    @unittest.skipUnless(torch.cuda.is_available() and importlib.util.find_spec("bitsandbytes"),
                         "CUDA/BNB unavailable")
    def test_disk_backed_int8_stage_cycles_preserve_output_and_remove_cache(self):
        import bitsandbytes as bnb
        from ai_disk_store import DiskWeightStore
        names = ("language_model", "rvq_depth_decoder", "condition_encoder", "transformer", "vocoder")
        pipe = types.SimpleNamespace(**{name: Module().half().eval() for name in names})
        pipe.language_model.linear = bnb.nn.Linear8bitLt(4, 4, has_fp16_weights=False).half().eval()
        pipe.language_model.to("cuda:0")
        source = torch.randn(2, 4, device="cuda:0", dtype=torch.float16)
        with torch.inference_mode():
            expected = pipe.language_model(source).clone()
        with tempfile.TemporaryDirectory() as folder:
            store = DiskWeightStore([getattr(pipe, name) for name in names], root=Path(folder), allow_device=True)
            owned = store.directory
            owner = Int8StagePlacement(pipe, "cuda:0", disk_store=store)
            try:
                with torch.inference_mode():
                    for _ in range(3):
                        torch.testing.assert_close(pipe.language_model(source), expected, atol=.001, rtol=.001)
                        pipe.transformer(source)
                        owner.release()
            finally:
                owner.close()
            self.assertFalse(owned.exists())

    @unittest.skipUnless(torch.cuda.is_available() and importlib.util.find_spec("bitsandbytes"),
                         "Isolated CUDA/BNB candidate unavailable")
    def test_real_int8_stage_restores_cpu_storage_and_output(self):
        import bitsandbytes as bnb
        names = ("language_model", "rvq_depth_decoder", "condition_encoder", "transformer", "vocoder")
        pipe = types.SimpleNamespace(**{name: Module().half().eval() for name in names})
        pipe.language_model.linear = bnb.nn.Linear8bitLt(4, 4, has_fp16_weights=False).half().eval()
        pipe.language_model.to("cuda:0")
        source = torch.randn(2, 4, device="cuda:0", dtype=torch.float16)
        with torch.inference_mode():
            expected = pipe.language_model(source).clone()
        owner = Int8StagePlacement(pipe, "cuda:0")
        addresses = {name: [value.data_ptr() for value in getattr(pipe, name).parameters()] for name in names}
        baseline = None
        try:
            with torch.inference_mode():
                for _ in range(12):
                    actual = pipe.language_model(source)
                    torch.testing.assert_close(actual, expected, atol=.001, rtol=.001)
                    pipe.transformer(actual)
                    owner.release()
                    for name in names:
                        self.assertEqual([value.data_ptr() for value in getattr(pipe, name).parameters()], addresses[name])
                    state = pipe.language_model.linear.state
                    self.assertTrue(all(value.device.type == "cpu" for value in vars(state).values()
                                        if torch.is_tensor(value)))
                    # The first use of a new GEMM shape initializes CUDA library
                    # workspace. Subsequent stage cycles must not retain weights.
                    if baseline is None:
                        baseline = torch.cuda.memory_allocated()
                    self.assertLess(torch.cuda.memory_allocated() - baseline, 1024**2)
        finally:
            owner.close()

    @unittest.skipUnless(torch.cuda.is_available() and importlib.util.find_spec("bitsandbytes"),
                         "requires CUDA/BNB")
    def test_saved_int8_audio_head_reuses_rows_and_scales_across_requests(self):
        import bitsandbytes as bnb
        names = ("language_model", "rvq_depth_decoder", "condition_encoder", "transformer", "vocoder")
        pipe = types.SimpleNamespace(**{name: Module().eval() for name in names})
        lm = pipe.language_model
        lm.model = torch.nn.Module()
        lm.model.embed_tokens = embed = torch.nn.Embedding(512, 256, dtype=torch.bfloat16)
        lm.lm_head = head = bnb.nn.Linear8bitLt(256, 512, bias=False, threshold=6,
                                                has_fp16_weights=False).half().cuda().eval()
        ids = torch.tensor([0, 5, 318, 511], device="cuda:0")
        with torch.inference_mode():
            expected = head(embed(ids.cpu()).cuda())
        owner = Int8StagePlacement(pipe, "cuda:0", compact_vocab=True)
        self.addCleanup(owner.close)
        saved = head.weight.data_ptr()
        with torch.inference_mode(), patch("ai_partial_offload._AUDIO_ROWS", (128, 384)):
            for _ in range(2):
                owner.activate("ar")
                actual = lm.lm_head(lm.model.embed_tokens(ids))
                self.assertTrue(torch.equal(actual[:, 128:384], expected[:, 128:384]))
                self.assertTrue(torch.isneginf(actual[:, :128]).all())
                self.assertTrue(torch.isneginf(actual[:, 384:]).all())
                owner.activate("transformer")
                self.assertIs(lm.lm_head, head)
                self.assertIs(lm.model.embed_tokens, embed)
                self.assertEqual(head.weight.data_ptr(), saved)
                self.assertEqual(head.state.SCB.device.type, "cpu")

    def test_int8_stage_ownership_warm_reuse_and_failed_transition(self):
        names = ("language_model", "rvq_depth_decoder", "condition_encoder", "transformer", "vocoder")
        pipe = types.SimpleNamespace(**{name: Module() for name in names})
        # Exercise the placement lifecycle independently of optional BNB wheels.
        with patch("ai_partial_offload.move_int8_module", side_effect=lambda module, device: module.to(device)) as move:
            owner = Int8StagePlacement(pipe, "cpu")
            try:
                for _ in range(2):
                    pipe.language_model._hf_hook.pre_forward(pipe.language_model)
                    count = move.call_count
                    pipe.rvq_depth_decoder._hf_hook.pre_forward(pipe.rvq_depth_decoder)
                    self.assertEqual(move.call_count, count)
                    pipe.transformer(torch.randn(2, 4))
                    self.assertEqual(owner.stage, "transformer")
                    owner.release()
                move.side_effect = RuntimeError("allocation failed")
                with self.assertRaisesRegex(RuntimeError, "allocation failed"):
                    owner.activate("ar")
                self.assertEqual(owner.stage, "ar")
                move.side_effect = lambda module, device: module.to(device)
            finally:
                owner.close()
            self.assertIsNone(owner.stage)
            self.assertTrue(all(not hasattr(getattr(pipe, name), "_hf_hook") for name in names))

    def test_int8_stage_rejects_nested_placement_owner(self):
        names = ("language_model", "rvq_depth_decoder", "condition_encoder", "transformer", "vocoder")
        pipe = types.SimpleNamespace(**{name: Module() for name in names})
        pipe.language_model.linear._hf_hook = object()
        with patch("ai_partial_offload.move_int8_module") as move:
            with self.assertRaisesRegex(ValueError, "unhooked"):
                Int8StagePlacement(pipe, "cpu")
            move.assert_not_called()

    def run_case(self, device, stream, disk=False, reduce=False):
        lm = Module()
        lm.model = torch.nn.Module()
        lm.model.layers = torch.nn.ModuleList([Module() for _ in range(4)])
        lm.model.embed_tokens = torch.nn.Embedding(8, 4)
        lm.model.norm = torch.nn.LayerNorm(4)
        lm.lm_head = torch.nn.Linear(4, 8)
        pipe = types.SimpleNamespace(language_model=lm, **{name: Module() for name in
            ("rvq_depth_decoder", "condition_encoder", "transformer", "vocoder")})
        x = torch.randn(2, 4)
        with torch.no_grad():
            expected = x
            for block in lm.model.layers:
                expected = block(expected)
        temporary = tempfile.TemporaryDirectory()
        owner = PartialStagePlacement(pipe, ResidencyPlan(2, 0, 0, 0, 0, stream, "fits"), device,
                                      disk_backed=disk, cache_root=Path(temporary.name))
        cpu_addresses = [p.data_ptr() for p in lm.parameters()]
        try:
            with torch.inference_mode():
                for iteration in range(3):
                    if reduce and iteration == 1:
                        self.check_smaller_budget(owner, pipe, stream)
                    # Exercise the same direct root-hook call as MiniMax.
                    lm._hf_hook.pre_forward(lm)
                    result = x.to(device)
                    for block in lm.model.layers:
                        result = block(result)
                    torch.testing.assert_close(result.cpu(), expected)
                    self.assertEqual(next(lm.model.layers[-1].parameters()).device.type, "cpu")
                    pipe.transformer(result)
                    self.assertEqual(owner.stage, "transformer")
                    self.assertEqual(next(lm.model.layers[0].parameters()).device.type, "cpu")
                    self.assertEqual([p.data_ptr() for p in lm.parameters()], cpu_addresses)
                if stream:
                    lm._hf_hook.pre_forward(lm)
                    queued = []
                    addresses = None
                    for _ in range(64):
                        result = x.to(device)
                        for block in lm.model.layers:
                            result = block(result)
                        queued.append(result)
                        current = [buffer.data_ptr() for _, buffers in owner.staging.values()
                                   for buffer in buffers]
                        if addresses is None:
                            addresses = current
                        self.assertEqual(current, addresses)
                        self.assertEqual(len(owner.staging), 2)
                    for result in queued:
                        torch.testing.assert_close(result.cpu(), expected)
            self.assertGreater(owner.transfer_bytes, 0)
            owner.release()
            with patch.object(owner, "_move", side_effect=RuntimeError("allocation failed")):
                with self.assertRaisesRegex(RuntimeError, "allocation failed"):
                    owner.activate("ar")
            owner.release()
            self.assertEqual([p.data_ptr() for p in lm.parameters()], cpu_addresses)
        finally:
            owner.close()
            self.assertFalse(list(Path(temporary.name).iterdir()))
            temporary.cleanup()
        self.assertFalse(hasattr(lm, "_hf_hook"))
        self.assertFalse(lm.model.layers[-1]._forward_hooks)

    def check_smaller_budget(self, owner, pipe, stream):
        from ai_memory_manager import GIB, module_weight_bytes
        from diffusers_audio_pipeline import DiffusersAudioSession

        session = DiffusersAudioSession.__new__(DiffusersAudioSession)
        session.pipe, session._partial, session._int8_stage = pipe, owner, None
        session.device, session.execution_device = "cuda", "cuda:0"
        session.model_id, session.conservative = "minimax-music-3", False
        weights = {name: module_weight_bytes([model]) for name, model in owner.models.items()}
        session.execution_details = dict(offload="partial-resident", stageWeightBytes=weights,
                                         componentLoads=[{"loader": "streamed-bf16"}])
        block = module_weight_bytes([owner.blocks[0]])
        fixed = weights["language_model"] - 4 * block
        owner.plan = ResidencyPlan(2, fixed + 2 * block, 2 * block, 3 * GIB, 100, stream, "fits")
        budget = fixed + 3 * block + 3 * GIB + 100 + weights["rvq_depth_decoder"]
        store = owner.disk_store
        with patch("ai_execution_policy.device_budget", return_value=budget) as capacity, \
             patch("diffusers_audio_pipeline.available_host_memory", return_value=8 * GIB if stream else 2 * GIB):
            # The active stage cannot be rebound in place.
            self.assertTrue(session.needs_reload())
            owner.release()
            capacity.return_value = 3 * GIB
            self.assertTrue(session.needs_reload())
            self.assertEqual(owner.plan.resident_blocks, 2)
            capacity.return_value = budget
            self.assertFalse(session.needs_reload())
            self.assertFalse(session.needs_reload())
        self.assertEqual(owner.plan.resident_blocks, 1)
        self.assertEqual(set(owner.cpu_weights), {1, 2, 3})
        self.assertEqual(len(owner.handles), 6)
        self.assertIs(owner.disk_store, store)
        self.assertEqual(session.execution_details["previousResidentBlocks"], 2)

    def test_cached_disk_model_reduces_residency_without_reloading(self):
        self.run_case("cpu", False, disk=True, reduce=True)

    @unittest.skipUnless(torch.cuda.is_available(), "CUDA unavailable")
    def test_cached_cuda_prefetch_survives_residency_reduction(self):
        self.run_case("cuda", True, disk=True, reduce=True)

    def test_cpu_hooks_preserve_output_across_stages_and_warm_calls(self):
        self.run_case("cpu", False)

    @unittest.skipUnless(torch.cuda.is_available(), "CUDA unavailable")
    def test_cuda_synchronous_and_prefetched_parity(self):
        for stream in (False, True):
            with self.subTest(stream=stream):
                self.run_case("cuda", stream)

    def test_disk_backed_cpu_stage_parity_and_cleanup(self):
        self.run_case("cpu", False, disk=True)

    @unittest.skipUnless(torch.cuda.is_available(), "CUDA unavailable")
    def test_disk_backed_cuda_stage_parity_and_cleanup(self):
        for stream in (False, True):
            with self.subTest(stream=stream):
                self.run_case("cuda", stream, disk=True)


if __name__ == "__main__":
    unittest.main()

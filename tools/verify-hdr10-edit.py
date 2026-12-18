"""Author and independently verify the static HDR10 editing path.

Fixture encoding uses an external x265 build. App delivery and preview use the
bundled runtime. The pixel oracle works on decoded sample codes and separately
authored source planes. ST 2084 and BT.2020 definitions are documented in ITU-R
BT.2100 and BT.2020.
"""

import argparse
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import subprocess
import wave

import numpy as np
from PIL import Image


WIDTH, HEIGHT, FPS, SECONDS = 384, 192, 24, 3
FRAMES = FPS * SECONDS
PIXELS = WIDTH * HEIGHT
RATE = 48000
GRAY_NITS = (0.005, 0.1, 1, 10, 50, 100, 203, 500, 1000)
COLOR_NITS = ((180, 4, 4), (4, 180, 4), (4, 4, 180), (140, 80, 3),
              (4, 140, 90), (120, 5, 100), (96, 53, 28), (27, 52, 91), (75, 75, 75))
MASTER = {"red_x": "35400/50000", "red_y": "14600/50000",
          "green_x": "8500/50000", "green_y": "39850/50000",
          "blue_x": "6550/50000", "blue_y": "2300/50000",
          "white_point_x": "15635/50000", "white_point_y": "16450/50000",
          "min_luminance": "50/10000", "max_luminance": "10000000/10000"}
COLOR = {"color_range": "tv", "color_space": "bt2020nc",
         "color_primaries": "bt2020", "color_transfer": "smpte2084"}
M1, M2, C1, C2, C3 = 2610/16384, 2523/32, 3424/4096, 2413/128, 2392/128
KR, KB = 0.2627, 0.0593


def call(exe, *args, data=None):
    return subprocess.run(
        [str(exe), "-v", "error", *(str(x) for x in args)], input=data,
        capture_output=True, check=True,
    ).stdout


def pq_encode(nits):
    power = (np.asarray(nits)/10000) ** M1
    return ((C1 + C2 * power) / (1 + C3 * power)) ** M2


def pq_decode(signal):
    power = np.clip(signal, 0, 1) ** (1/M2)
    return 10000 * (np.maximum(power - C1, 0) / (C2 - C3 * power)) ** (1/M1)


def codes(rgb_nits):
    r, g, b = pq_encode(rgb_nits)
    y = KR * r + (1 - KR - KB) * g + KB * b
    return tuple(round(code) for code in
                 (64 + 876*y, 512 + 896*(b-y)/(2*(1-KB)), 512 + 896*(r-y)/(2*(1-KR))))


def chart():
    """Authored planar 10-bit video. All source blocks and marker cells are chroma aligned."""
    y = np.full((HEIGHT, WIDTH), 64, dtype="<u2")
    u = np.full((HEIGHT//2, WIDTH//2), 512, dtype="<u2")
    v = u.copy()
    for row, patches in enumerate(([tuple([n]*3) for n in GRAY_NITS], COLOR_NITS)):
        for column, values in enumerate(patches):
            first_x, first_y = column * 32, row * 64
            yy, uu, vv = codes(values)
            y[first_y:first_y+64, first_x:first_x+32] = yy
            u[first_y//2:(first_y+64)//2, first_x//2:(first_x+32)//2] = uu
            v[first_y//2:(first_y+64)//2, first_x//2:(first_x+32)//2] = vv
    color_bytes = u.tobytes() + v.tobytes()
    frames = []
    for frame in range(FRAMES):
        luma = y.copy()
        for bit in range(7):
            x = 12 + 20 * bit
            luma[146:178, x:x+16] = codes((203, 203, 203))[0] if frame & (1 << bit) else 64
        x = 18 + 3 * frame
        luma[132:142, x:x+12] = codes((500, 500, 500))[0]
        frames.append(luma.tobytes() + color_bytes)
    return b"".join(frames)


def make_fixtures(folder, author, muxer, probe):
    folder.mkdir(parents=True, exist_ok=False)
    t = np.arange(FRAMES*RATE//FPS) / RATE
    stereo = np.transpose([
        0.18*np.sin(2*np.pi*(410*t + 18*t*t))*(0.7 + 0.3*np.sin(2*np.pi*t)),
        0.14*np.sin(2*np.pi*(690*t + 31*t*t))*(0.7 + 0.3*np.cos(2*np.pi*3*t)),
    ])
    sound = folder / "source-tone.wav"
    with wave.open(str(sound), "wb") as stream:
        stream.setnchannels(2)
        stream.setsampwidth(2)
        stream.setframerate(RATE)
        stream.writeframes(np.round(stereo * 32767).astype("<i2").tobytes())
    data = chart()
    x265 = ("pools=1:frame-threads=1:log-level=error:repeat-headers=1:lossless=1:"
            "colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc")
    for name, mastering in (("hdr10-edit", True), ("no-mastering", False)):
        metadata = ":hdr10=1:master-display=G(8500,39850)B(6550,2300)R(35400,14600)WP(15635,16450)L(10000000,50):max-cll=1000,400"
        original = folder / f"{name}-encoder.mp4"
        call(author, "-nostdin", "-n", "-f", "rawvideo", "-pixel_format", "yuv420p10le",
             "-video_size", f"{WIDTH}x{HEIGHT}", "-framerate", FPS, "-i", "pipe:0",
             "-i", sound, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx265", "-profile:v", "main10",
             "-x265-params", x265 + (metadata if mastering else ""), "-tag:v", "hvc1",
             "-color_range", "tv", "-c:a", "aac", "-b:a", "192k", "-movflags", "+write_colr",
             original, data=data)
        call(muxer, "-nostdin", "-n", "-i", original, "-map", "0:v:0", "-map", "0:a:0", "-c", "copy",
             "-movflags", "+write_colr", folder / f"{name}.mp4")
    source = folder / "hdr10-edit.mp4"
    original = source.read_bytes()
    colr = b"colrnclx" + bytes.fromhex("00090010000900")
    assert original.count(colr) == 1
    (folder / "bad-container.mp4").write_bytes(original.replace(colr, b"colrnclx" + bytes.fromhex("00010010000900")))
    call(author, "-nostdin", "-n", "-i", source, "-map", "0:v:0", "-c:v", "copy",
         "-bsf:v", "hevc_metadata=transfer_characteristics=18", "-color_trc", "arib-std-b67",
         "-movflags", "+write_colr", folder / "hlg.mp4")
    assert decode_picture(author, source).tobytes() == data, "Fixture encoder changed the authored samples"
    assert hdr_metadata(probe, source)["master"] == {k: float(Fraction(v)) for k, v in MASTER.items()}
    assert read_json(probe, folder / "hlg.mp4", "-select_streams", "v:0", "-show_streams")["streams"][0]["color_transfer"] == "arib-std-b67"
    (folder / "source.json").write_text(json.dumps({
        "file": source.name, "sha256": hashlib.sha256(original).hexdigest(), "frames": FRAMES,
        "grayscaleNits": GRAY_NITS, "saturatedPatchCodes": [codes(c) for c in COLOR_NITS],
    }, indent=2), encoding="utf-8")
    print(source)


def read_json(probe, media, *args):
    return json.loads(call(probe, *args, "-of", "json", media))


def hdr_metadata(probe, media):
    info = read_json(probe, media, "-select_streams", "v:0", "-read_intervals", "%+#32", "-show_frames", "-show_streams")
    stream = info["streams"][0]
    for key, value in COLOR.items():
        assert stream.get(key) == value, (media, key, stream.get(key))
    assert stream["pix_fmt"] == "yuv420p10le"
    side = {}
    for item in [stream, *info.get("frames", [])]:
        for entry in item.get("side_data_list", []):
            side[entry["side_data_type"]] = entry
    mastering, light = side["Mastering display metadata"], side["Content light level metadata"]
    return {
        "codec": stream["codec_name"],
        "color": COLOR,
        "master": {key: float(Fraction(mastering[key])) for key in MASTER},
        "light": {key: int(light[key]) for key in ("max_content", "max_average")},
    }


def picture_packets(probe, media):
    rows = read_json(probe, media, "-select_streams", "v:0", "-show_packets", "-show_data_hash", "sha256",
                     "-show_entries", "packet=pts_time,dts_time,duration_time,data_hash")
    return rows["packets"]


def decode_picture(ffmpeg, media):
    raw = call(ffmpeg, "-nostdin", "-threads", 2, "-i", media, "-map", "0:v:0", "-c:v", "rawvideo", "-threads", 1,
               "-pix_fmt", "yuv420p10le", "-f", "rawvideo", "pipe:1")
    return np.frombuffer(raw, dtype="<u2").reshape((-1, 3*PIXELS//2))


def decode_audio(ffmpeg, media):
    raw = call(ffmpeg, "-nostdin", "-threads", 2, "-i", media, "-map", "0:a:0", "-c:a", "pcm_f32le", "-f", "f32le", "pipe:1")
    return np.frombuffer(raw, dtype="<f4").reshape((-1, 2))


def crop_expected(raw):
    """First edited segment crops source to 288×192, centered without scaling."""
    y = raw[:PIXELS].reshape((HEIGHT, WIDTH))
    u, v = raw[PIXELS:].reshape((2, HEIGHT//2, WIDTH//2))
    planes = (
        np.pad(y[:, :288], ((0, 0), (48, 48)), constant_values=64),
        np.pad(u[:, :144], ((0, 0), (24, 24)), constant_values=512),
        np.pad(v[:, :144], ((0, 0), (24, 24)), constant_values=512),
    )
    return np.concatenate([plane.ravel() for plane in planes])


def expected_preview_rgb(source_codes):
    """Independent double-precision oracle for the production SDR reference."""
    y, cb, cr = source_codes
    y, cb, cr = (y - 64)/876, (cb - 512)/896, (cr - 512)/896
    r, b = y + 2*(1-KR)*cr, y + 2*(1-KB)*cb
    g = (y - KR*r - KB*b)/(1-KR-KB)
    rgb = np.array([
        [1.660491, -.587641, -.072850],
        [-.124550, 1.132900, -.008350],
        [-.018151, -.100579, 1.118730],
    ]) @ pq_decode([r, g, b])
    luma = max(0, np.dot([.2126, .7152, .0722], rgb))
    neutral = luma / (luma+100)
    scaled = rgb / (luma+100)
    saturation = min([1.] + [
        neutral/(neutral-c) if c < 0 else (1-neutral)/(c-neutral)
        for c in scaled if c < 0 or c > 1
    ])
    gamut = np.clip(neutral + saturation*(scaled-neutral), 0, 1)
    oetf = np.where(gamut <= .0031308, 12.92*gamut, 1.055*gamut**(1/2.4)-.055)
    return np.rint(255 * oetf).astype(int)


def preview_pixels(file):
    image = np.asarray(Image.open(file).convert("RGB")).astype(int)
    height, width, _ = image.shape

    def patch(x, y):
        left, right = [round((x + d) / WIDTH * width) for d in (-5, 5)]
        top, bottom = [round((y + d) / HEIGHT * height) for d in (-5, 5)]
        return np.rint(np.median(image[top:bottom, left:right], axis=(0, 1))).astype(int)

    gray = np.array([patch(16 + 32*i, 32) for i in range(len(GRAY_NITS))])
    colors = np.array([patch(16 + 32*i, 96) for i in range(len(COLOR_NITS))])
    marker = sum(int(patch(20 + 20*i, 160).mean() > 80) << i for i in range(7))
    assert gray[-1].mean() - gray[-2].mean() >= 6, (file, gray)
    assert np.all(np.diff(gray[2:].mean(axis=1)) >= 3), (file, gray)
    assert np.max(np.ptp(gray, axis=1)) <= 3, (file, gray)
    for channel, pixel in enumerate(colors[:3]):
        assert pixel[channel] >= max(np.delete(pixel, channel)) + 45, (file, channel, pixel)
    calibrated = np.array([expected_preview_rgb(codes(values))
                           for values in [*((n, n, n) for n in GRAY_NITS), *COLOR_NITS]])
    errors = np.abs(np.concatenate([gray, colors]) - calibrated)
    assert errors.max() <= 8, (file, errors, gray, colors, calibrated)
    return {
        "grayRGB": gray.tolist(), "colorRGB": colors.tolist(),
        "sourceFrameMarker": marker, "referenceRGB": calibrated.tolist(), "maxRgbCodeError": int(errors.max()),
    }


def verify(folder, fixtures, ffmpeg, probe):
    source = fixtures / "hdr10-edit.mp4"
    copied = folder / "hdr10-copy" / "video.mp4"
    delivery = folder / "hdr10-edited"
    edited = delivery / "video.mkv"
    reference = json.loads((fixtures / "source.json").read_text(encoding="utf-8"))
    assert hashlib.sha256(source.read_bytes()).hexdigest() == reference["sha256"]
    source_hdr = hdr_metadata(probe, source)
    assert source_hdr["codec"] == "hevc"
    assert hdr_metadata(probe, copied) == source_hdr
    assert len(picture_packets(probe, source)) == FRAMES
    assert picture_packets(probe, source) == picture_packets(probe, copied), "Original picture hashes or timing changed"
    orig_report = json.loads((copied.parent / "delivery.json").read_text(encoding="utf-8-sig"))
    view_report = json.loads((edited.parent / "delivery.json").read_text(encoding="utf-8-sig"))
    assert orig_report["verifiedHdr10OriginalPicture"] is True and orig_report["videoEncoder"] == "copy"
    assert view_report["verifiedHdr10EditedPicture"] is True and view_report["videoEncoder"] == "ffv1"
    assert view_report["colorMode"] == "hdr10" and view_report["staticMetadataPolicy"] == "source-declarations"
    color = hdr_metadata(probe, edited)
    assert color.pop("codec") == "ffv1"
    for key, value in source_hdr["master"].items():
        assert abs(value - color["master"][key]) < 2e-5, (key, color)
    assert color["light"] == source_hdr["light"] == {"max_content": 1000, "max_average": 400}
    chart_data = np.frombuffer(chart(), dtype="<u2").reshape((FRAMES, 3*PIXELS//2))
    decoded = decode_picture(ffmpeg, edited)
    first = np.array([crop_expected(frame) for frame in chart_data[12:36]])
    expected = np.concatenate([first, chart_data[36:60]])
    assert decoded.shape == expected.shape, (decoded.shape, expected.shape)
    assert np.array_equal(decoded, expected), "Edited picture did not preserve the original PQ/BT.2020 sample codes, crop or frame identity"
    audio = decode_audio(ffmpeg, edited)
    mix = decode_audio(ffmpeg, delivery / "mix.wav")
    assert audio.shape == (2*RATE, 2) and np.array_equal(audio, mix), "Published movie did not preserve the rendered stereo PCM"
    original_audio = decode_audio(ffmpeg, source)[RATE//2:5*RATE//2]
    assert np.array_equal(audio, original_audio), "The linked soundtrack did not retain exact source samples through trim/split/crop"
    images = {name: preview_pixels(folder / name) for name in
              ("hdr-monitor.jpg", "hdr-head.jpg", "hdr-tail.jpg", "hdr-still-step.jpg")}
    for name, index in (("hdr-monitor.jpg", 24), ("hdr-head.jpg", 0), ("hdr-tail.jpg", FRAMES-1),
                        ("hdr-still-step.jpg", 36)):
        assert images[name]["sourceFrameMarker"] == index, (name, images[name], index)
    report = {
        "sourceFrameCount": FRAMES, "editedFrameCount": len(decoded),
        "originalPacketTimingAndHashesMatch": True, "editedPqAndChromaCodeParity": True,
        "hdrEdited": color, "expectedLuminanceNits": GRAY_NITS, "preview": images,
        "editedStereoFrames": len(audio), "identicalMoviePcmAndMaster": True,
        "identicalPcmToDecodedSourceAtTrim": True,
        "physicalHdrMonitoring": "not_asserted", "deadlineQualification": "deferred",
    }
    (folder / "independent-hdr10-edit.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("Verified packet-preserving HDR10 copy, 48 exact edited PQ frames, 96,000 stereo PCM frames, and four previews.")


def verify_motion(folder):
    observed = json.loads((folder / "hdr-motion.json").read_text(encoding="utf-8"))
    indices = []
    for sample in observed:
        colors = preview_pixels(folder / sample["name"])
        expected = round(sample["picture"] * FPS)
        assert colors["sourceFrameMarker"] == expected, (sample, colors)
        indices.append(expected)
        sample["colors"] = colors
    assert len(indices) == 3 and indices == sorted(set(indices)), indices
    (folder / "independent-hdr10-motion.json").write_text(json.dumps({
        "samples": observed, "frameIndices": indices, "physicalHdrMonitoring": "not_asserted",
        "hardwareLatency": "not_asserted", "deadlineQualification": "deferred",
    }, indent=2), encoding="utf-8")
    print("Verified three distinct timed picture markers and color from the ordinary playback decoder.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("fixtures", "verify", "motion"))
    parser.add_argument("folder", type=Path)
    parser.add_argument("--fixtures", type=Path)
    parser.add_argument("--author", default="ffmpeg")
    parser.add_argument("--probe", default="ffprobe")
    parser.add_argument("--bundled-muxer", type=Path, default=Path("build/OpenStudio_artefacts/Debug/ffmpeg.exe"))
    args = parser.parse_args()
    if args.mode == "fixtures":
        make_fixtures(args.folder.resolve(), args.author, args.bundled_muxer.resolve(), args.probe)
    elif args.mode == "motion":
        verify_motion(args.folder.resolve())
    else:
        if not args.fixtures:
            parser.error("--fixtures is required for verification")
        verify(args.folder.resolve(), args.fixtures.resolve(), args.author, args.probe)

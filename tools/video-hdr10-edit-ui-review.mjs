import path from "node:path";
import { writeFile } from "node:fs/promises";

// The chart authored by verify-hdr10-edit.py puts static PQ/color patches and
// a frame-specific binary marker in every source frame. Decode the assets from
// this actual WebView separately to check visible pixels and timeline timing.
export async function reviewHdr10Edit({ page, source, output, check, openPanel, dialog, panel }) {
  const admission = await page.evaluate(async file => {
    const { store } = window.__videoQA;
    await store.getState().importExternalMediaAtTimeline({filePath:file,startTime:0});
    const owner = store.getState().tracks.find(track => track.linkedVideoOwner);
    const clip = owner?.clips[0];
    store.getState().setZoom(180);
    return {
      id: clip?.id, geometry: clip?.linkedVideo?.displayGeometry, duration: clip?.duration,
      audio: clip?.linkedVideo?.hasAudio, videoOwners: store.getState().tracks.filter(t => t.linkedVideoOwner).length,
    };
  }, source);
  check("tagged HDR10 with source audio imports as a three-second linked video", admission.videoOwners === 1
    && admission.geometry?.hdr10 === true && admission.geometry.width === 384
    && admission.geometry.height === 192 && admission.duration === 3 && admission.audio);

  const rejected = await page.evaluate(async root => {
    const { store } = window.__videoQA;
    const original = store.getState().tracks;
    const outcomes = [];
    for (const name of ["no-mastering.mp4", "bad-container.mp4", "hlg.mp4"]) {
      let reason = "";
      try {
        await store.getState().importExternalMediaAtTimeline({filePath:root + "/" + name,startTime:4});
      } catch (error) {
        reason = String(error);
      }
      outcomes.push({name, reason:reason || store.getState().toastMessage, unchanged:store.getState().tracks === original});
    }
    return outcomes;
  }, path.dirname(source));
  await writeFile(path.join(output, "hdr-admission-rejections.json"), JSON.stringify(rejected, null, 2));
  check("missing mastering metadata, mismatched MP4 tags and HLG leave the open edit intact",
    rejected.every(item => item.unchanged) && /mastering|light level/i.test(rejected[0].reason)
    && /HDR|color|primaries/i.test(rejected[1].reason) && /HDR|HLG|SDR/i.test(rejected[2].reason));

  await page.waitForFunction(id => {
    const stage = window.Konva.stages.find(s => s.container().closest(".timeline-container"));
    const group = stage?.findOne(".linked-clip-" + id);
    return ["head", "tail"].every(role => group?.findOne(".linked-video-" + role)?.image()?.naturalWidth > 0);
  }, admission.id, {timeout:20000});
  const thumbs = await page.evaluate(id => {
    const stage = window.Konva.stages.find(s => s.container().closest(".timeline-container"));
    const group = stage.findOne(".linked-clip-" + id);
    return ["head", "tail"].map(role => group.findOne(".linked-video-" + role).image().src.split(",")[1]);
  }, admission.id);
  for (const [index, role] of ["head", "tail"].entries()) {
    await writeFile(path.join(output, "hdr-" + role + ".jpg"), Buffer.from(thumbs[index], "base64"));
  }
  check("timeline has separately decoded original HDR head and tail pictures", thumbs[0] !== thumbs[1]);

  await page.evaluate(() => window.__videoQA.store.getState().seekTo(1));
  await openPanel();
  const monitor = page.getByRole("region", {name:"Synchronized video preview", exact:true});
  const preview = monitor.locator("img");
  const exported = page.getByRole("region", {name:"Video export", exact:true});
  const exportButton = exported.getByRole("button", {name:"Export video package", exact:true});
  const field = name => exported.getByLabel(name, {exact:true});

  const awaitPicture = async (sourceTime, destinationName) => {
    await page.waitForFunction(t => {
      const frame = document.querySelector('[aria-label="Synchronized video preview"] img');
      return frame?.naturalWidth > 0 && Math.abs(Number(frame.dataset.videoFrameTime) - t) < .0001;
    }, sourceTime, {timeout:20000});
    const data = await preview.evaluate(img => ({
      bytes: img.src.split(",")[1],
      width: img.naturalWidth, height: img.naturalHeight,
      clock: Number(img.dataset.videoClock), sourceTime: Number(img.dataset.videoFrameTime),
    }));
    await writeFile(path.join(output, destinationName), Buffer.from(data.bytes, "base64"));
    return data;
  };
  await monitor.getByText(/HDR10.*(?:SDR|tone.map)/i).first().waitFor();
  const still = await awaitPicture(1, "hdr-monitor.jpg");
  check("stopped HDR source is routed to the labelled SDR reference preview", still.width === 384 && still.height === 192 && still.clock === 1);
  await page.evaluate(() => window.__videoQA.store.getState().seekTo(35/24));
  await awaitPicture(35/24, "hdr-still-before-step.jpg");
  await monitor.getByRole("button", {name:"Next frame", exact:true}).click();
  const stepped = await awaitPicture(1.5, "hdr-still-step.jpg");
  check("HDR frame step advances the picture by one native 24 fps frame", stepped.sourceTime === 1.5 && stepped.clock === 1.5);

  async function deliver(name) {
    await field("Delivery parent folder").fill(output);
    await field("New delivery folder").fill(name);
    await exportButton.click({timeout:12000});
    const done = exported.getByRole("status").filter({hasText:name});
    const failed = dialog().getByRole("alert");
    await done.or(failed).first().waitFor({timeout:120000});
    if (!await done.isVisible()) throw new Error(name + " failed. " + (await failed.allTextContents()).join(" "));
  }
  await field("Picture export mode").selectOption("copy");
  await deliver("hdr10-copy");
  check("unmodified source remains eligible for the HDR10 original-picture MP4 action", true);

  await field("Picture export mode").selectOption("encode");
  await panel().getByLabel("Source trim start (seconds)", {exact:true}).fill("0.5");
  await panel().getByLabel("Linked duration (seconds)", {exact:true}).fill("2");
  await panel().getByRole("button", {name:"Apply linked move / trim", exact:true}).click();
  await page.waitForFunction(() => {
    const clip = window.__videoQA.store.getState().tracks.find(t => t.linkedVideoOwner)?.clips[0];
    return clip?.offset === .5 && clip.duration === 2;
  });
  await page.evaluate(() => window.__videoQA.store.getState().seekTo(1));
  await panel().getByRole("button", {name:"Split linked clip at cursor", exact:true}).click();
  await page.waitForFunction(() => window.__videoQA.store.getState().tracks.find(t => t.linkedVideoOwner)?.clips.length === 2);
  await panel().getByRole("button", {name:/ · 1$/}).click();
  await panel().getByLabel("Crop right (%)", {exact:true}).fill("75");
  await panel().getByRole("button", {name:"Apply picture crop", exact:true}).click();
  await page.waitForFunction(() => window.__videoQA.store.getState().tracks.find(t => t.linkedVideoOwner)?.clips[0].linkedVideo.crop?.right === .75);
  const timeline = await page.evaluate(() => window.__videoQA.store.getState().tracks.find(t => t.linkedVideoOwner).clips.map(clip => ({
    timeline:clip.startTime, offset:clip.offset, duration:clip.duration, crop:clip.linkedVideo.crop, hdr:clip.linkedVideo.displayGeometry.hdr10,
  })));
  check("linked trim, split and crop produce contiguous HDR segments with their original audio offsets",
    timeline[0].timeline === 0 && timeline[0].offset === .5 && timeline[0].duration === 1 && timeline[0].crop.right === .75
    && timeline[1].timeline === 1 && timeline[1].offset === 1.5 && timeline[1].duration === 1 && !timeline[1].crop
    && timeline.every(clip => clip.hdr));
  await writeFile(path.join(output, "hdr-edited-timeline.json"), JSON.stringify(timeline, null, 2));
  await page.evaluate(() => window.__videoQA.store.getState().seekTo(.25));
  await preview.waitFor({timeout:20000});
  await page.waitForFunction(() => {
    const img = document.querySelector('[aria-label="Synchronized video preview"] img');
    return img && Math.abs(img.parentElement.getBoundingClientRect().width / img.parentElement.getBoundingClientRect().height - 1.5) < .02;
  });
  check("cropped HDR clip uses the retained rectangle in the monitor", true);
  await exported.getByRole("button", {name:"Use picture bounds", exact:true}).click();
  check("editable HDR range selects the HDR10 FFV1 and PCM Matroska format",
    await field("Video delivery format").inputValue() === "mkv"
    && /HDR10.*FFV1/.test(await field("Video delivery format").locator("option:checked").textContent()));
  await deliver("hdr10-edited");
  check("edited HDR10 Matroska publishes via the visible deliver action", true);
  await exported.screenshot({path:path.join(output, "hdr10-edited-ui.png")});
}

// Optional follow-up with the ordinary app launch. This leaves audio device
// preferences alone and documents the native sample clock, not wall-clock QA.
export async function reviewHdr10Motion({ page, source, output, check, openPanel }) {
  await page.evaluate(async file => {
    const { store } = window.__videoQA;
    await store.getState().importExternalMediaAtTimeline({filePath:file,startTime:0});
    await store.getState().seekTo(.375);
  }, source);
  await openPanel();
  const monitor = page.getByRole("region", {name:"Synchronized video preview", exact:true});
  await monitor.getByText(/HDR10.*(?:SDR|tone.map)/i).first().waitFor();
  await monitor.locator("img").waitFor();
  const samples = [];
  await page.evaluate(() => window.__videoQA.store.getState().play());
  try {
    for (const [index, threshold] of [.625, 1.125, 1.625].entries()) {
      await page.waitForFunction(t => {
        const img = document.querySelector('[aria-label="Synchronized video preview"] img');
        return window.__videoQA.store.getState().transport.isPlaying
          && Number(img?.dataset.videoFrameTime) >= t && !!img?.naturalWidth;
      }, threshold, {timeout:10000});
      const observed = await monitor.locator("img").evaluate(img => ({
        bytes: img.src.split(",")[1],
        picture: Number(img.dataset.videoFrameTime), clock: Number(img.dataset.videoClock),
        decoderStarts: Number(img.dataset.videoDecoderStarts),
      }));
      const name = "hdr-motion-" + index + ".jpg";
      await writeFile(path.join(output, name), Buffer.from(observed.bytes, "base64"));
      samples.push({name, picture:observed.picture, clock:observed.clock, decoderStarts:observed.decoderStarts});
    }
  } finally {
    await page.evaluate(() => window.__videoQA.store.getState().pause());
  }
  check("configured audio transport advances through three distinct color picture requests",
    samples.every((frame, i) => i === 0 || frame.picture > samples[i-1].picture && frame.clock > samples[i-1].clock));
  check("one persistent decoder serves the observed playback interval",
    samples.every(frame => frame.decoderStarts === samples[0].decoderStarts));
  await writeFile(path.join(output, "hdr-motion.json"), JSON.stringify(samples, null, 2));
}

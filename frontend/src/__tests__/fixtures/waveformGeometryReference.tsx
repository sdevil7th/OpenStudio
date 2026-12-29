// Frozen pre-optimization drawing oracle; do not replace with the production builder.
import { waveformChannels, waveformValue, type WaveformData } from "../../utils/waveformData";
import React, { memo } from "react";
import { Line, Shape, Text } from "react-konva";
import type { AudioClip } from "../../store/useDAWStore";
import type { WaveformPeak } from "../../services/NativeBridge";
import { getClipPlaybackGainEnvelope, interpolateClipGain } from "../../utils/clipCrossfades";
import { fadeCurve } from "../../utils/fadeUtils";
import { computeSpectrogramBandGeometry, type TimelineVerticalScaleView } from "../../utils/contextWheelBehaviors";

interface WaveformProps {
  clip: AudioClip;
  width: number;
  clipHeight: number;
  trackColor: string;
  trackWaveformZoom: number;
  pixelsPerSecond: number;
  fileSR: number;
  cacheSpp: number;
  alignedStartSample: number;
  peakScale: number;
  waveformData?: WaveformData;
  previewWaveformData?: WaveformPeak[];
  waveformScaleView: TimelineVerticalScaleView;
  visibleStartPx: number;
  visibleEndPx: number;
  isSpectral: boolean;
}

// Translation belongs to the parent Group. Interior clips retain their source
// geometry while scrolling; edge clips rebuild only the visible source window.
// Mounted, visible clips own this cache, so retirement cannot retain old artwork.
export const ReferenceTimelineWaveform = memo(function ReferenceTimelineWaveform({
  clip, width, clipHeight, trackColor, trackWaveformZoom, pixelsPerSecond,
  fileSR, cacheSpp, alignedStartSample, peakScale, waveformData,
  previewWaveformData, waveformScaleView, visibleStartPx, visibleEndPx, isSpectral,
}: WaveformProps) {
  const x = 0, clipY = 0;
  const waveformHeight = Math.max(8, clipHeight - 10);
  // Generate waveform points for Line drawing.
  // Only renders the visible portion of the clip within the viewport,
  // so large clips don't generate tens of thousands of off-screen points.
  const playbackGainEnvelope = getClipPlaybackGainEnvelope(clip);
  const generateWaveformPoints = (): React.ReactNode[] => {
    if (!waveformData || waveformData.length === 0) return [];

    const numChannels = waveformChannels(waveformData) || 1;
    const waveforms: React.ReactNode[] = [];

    // Apply clip gain and per-track waveform vertical zoom to visualization
    const baseGain = clip.volumeDB <= -60 ? 0 : Math.pow(10, clip.volumeDB / 20);
    const gainFactor = baseGain * trackWaveformZoom;

    // waveformData starts at alignedStartSample (not sample 0).
    // clipStartInData: offset (in peaks) from waveformData[0] to the clip's audio start.
    // Can be negative when alignedStartSample > clipStartSampleInFile (clip starts before tile).
    const clipStartSampleInFile = (clip.offset || 0) * fileSR;
    const clipStartInData = (clipStartSampleInFile - alignedStartSample) / cacheSpp;
    const totalAvailablePeaks = Math.max(0, waveformData.length - Math.max(0, clipStartInData));
    // When clipStartInData < 0, the fetched data starts this many clip-pixels after pixel 0.
    // totalClipPeaks must account for this offset so visibleEnd is computed correctly.
    const dataStartInClipPx = clipStartInData < 0 ? Math.ceil(-clipStartInData / peakScale) : 0;
    const totalClipPeaks = Math.min(Math.ceil(width), dataStartInClipPx + Math.ceil(totalAvailablePeaks / peakScale));

    // Clamp to visible viewport: only iterate over pixels that are on screen
    const visibleStart = visibleStartPx;
    const visibleEnd = Math.min(totalClipPeaks, visibleEndPx);
    if (visibleEnd <= visibleStart) return [];

    // Render each channel separately
    for (let ch = 0; ch < numChannels; ch++) {
      const points = new Array<number>(Math.ceil(visibleEnd - visibleStart) * 4);
      let pointCount = 0;
      const channelHeight = waveformHeight / numChannels;
      const channelY = clipY + 5 + ch * channelHeight;
      const centerY = channelY
        + channelHeight / 2
        + waveformScaleView.verticalOffset * (channelHeight / 2 - 2);
      const halfHeight = channelHeight / 2 - 2;

      // Draw top half (max values) — only visible peaks
      for (let i = visibleStart; i < visibleEnd; i++) {
        // dataIndex correctly maps pixel i → waveformData entry, accounting for
        // both clip.offset and the tile-alignment gap (clipStartInData can be negative).
        const dataIndex = Math.floor(clipStartInData + i * peakScale);
        if (dataIndex < 0 || dataIndex >= waveformData.length) continue;
        let maximum = waveformValue(waveformData, dataIndex, ch, true);
        if (maximum === undefined) continue;
        for (let bin = dataIndex + 1; bin < Math.min(waveformData.length, Math.ceil(clipStartInData + (i + 1) * peakScale)); bin++) {
          maximum = Math.max(maximum, waveformValue(waveformData, bin, ch, true) ?? maximum);
        }

        // Per-pixel fade attenuation
        const timeInClip = i / pixelsPerSecond;
        let fadeMult = 1;
        if (clip.fadeIn > 0 && timeInClip < clip.fadeIn) {
          fadeMult *= fadeCurve(timeInClip / clip.fadeIn, clip.fadeInShape ?? 0);
        }
        if (clip.fadeOut > 0 && timeInClip > clip.duration - clip.fadeOut) {
          fadeMult *= fadeCurve((clip.duration - timeInClip) / clip.fadeOut, clip.fadeOutShape ?? 0);
        }
        const pixelGain = gainFactor * fadeMult * interpolateClipGain(playbackGainEnvelope, timeInClip);

        const px = x + i;
        const scaledMax = Math.max(-1, Math.min(1, maximum * pixelGain));
        const py = centerY - scaledMax * halfHeight;
        points[pointCount++] = px; points[pointCount++] = py;
      }

      // Draw bottom half (min values, reversed) — only visible peaks
      for (let i = visibleEnd - 1; i >= visibleStart; i--) {
        const dataIndex = Math.floor(clipStartInData + i * peakScale);
        if (dataIndex < 0 || dataIndex >= waveformData.length) continue;
        let minimum = waveformValue(waveformData, dataIndex, ch, false);
        if (minimum === undefined) continue;
        for (let bin = dataIndex + 1; bin < Math.min(waveformData.length, Math.ceil(clipStartInData + (i + 1) * peakScale)); bin++) {
          minimum = Math.min(minimum, waveformValue(waveformData, bin, ch, false) ?? minimum);
        }

        // Per-pixel fade attenuation
        const timeInClip = i / pixelsPerSecond;
        let fadeMult = 1;
        if (clip.fadeIn > 0 && timeInClip < clip.fadeIn) {
          fadeMult *= fadeCurve(timeInClip / clip.fadeIn, clip.fadeInShape ?? 0);
        }
        if (clip.fadeOut > 0 && timeInClip > clip.duration - clip.fadeOut) {
          fadeMult *= fadeCurve((clip.duration - timeInClip) / clip.fadeOut, clip.fadeOutShape ?? 0);
        }
        const pixelGain = gainFactor * fadeMult * interpolateClipGain(playbackGainEnvelope, timeInClip);

        const px = x + i;
        const scaledMin = Math.max(-1, Math.min(1, minimum * pixelGain));
        const py = centerY - scaledMin * halfHeight;
        points[pointCount++] = px; points[pointCount++] = py;
      }

      points.length = pointCount;
      if (pointCount > 0) {
        const waveColor = clip.color || trackColor;
        waveforms.push(
          <Line
            key={`waveform-${clip.id}-ch${ch}`}
            perfectDrawEnabled={false}
            points={points}
            fill={waveColor}
            opacity={0.6}
            closed
            stroke={waveColor}
            strokeWidth={1}
            tension={0}
            lineCap="round"
            lineJoin="round"
            listening={false}
          />,
        );
      }
    }

    return waveforms;
  };

  // Spectral view: amplitude-based heat map rendering using existing peak data
  const generateSpectralView = (): React.ReactNode[] => {
    if (!waveformData || waveformData.length === 0) return [];
    const shapes: React.ReactNode[] = [];
    const wfHeight = waveformHeight;
    const clipStartPeak = ((clip.offset || 0) * fileSR - alignedStartSample) / cacheSpp;
    const totalAvailablePeaks = Math.max(0, waveformData.length - clipStartPeak);
    const totalClipPeaks = Math.min(Math.ceil(width), Math.ceil(totalAvailablePeaks / peakScale));
    const visibleStart = visibleStartPx;
    const visibleEnd = Math.min(totalClipPeaks, visibleEndPx);
    if (visibleEnd <= visibleStart) return [];
    const BAND_COUNT = 8;
    const bandGeometry = computeSpectrogramBandGeometry({
      height: wfHeight,
      bandCount: BAND_COUNT,
      scale: waveformScaleView.spectrogramScale,
      verticalOffset: waveformScaleView.verticalOffset,
    });
    const colWidth = Math.max(1, Math.ceil(4 / peakScale));
    const cells: { x: number; y: number; width: number; height: number; color: string }[] = [];
    const floorDb = Math.max(-120, Math.min(-20, waveformScaleView.spectrogramDbFloor));
    // Retain bounded drawing instructions with the visible source window. A
    // layer repaint need not recompute decibels/colors or allocate Konva nodes.
    for (let i = visibleStart; i < visibleEnd; i += colWidth) {
      const dataIndex = Math.floor(clipStartPeak + i * peakScale);
      const maximum = waveformValue(waveformData, dataIndex, 0, true);
      if (maximum === undefined) continue;
      const amp = Math.min(1, Math.max(0, Math.abs(maximum)));
      const amplitudeDb = 20 * Math.log10(Math.max(0.000001, amp));
      const visibleAmplitude = Math.max(0, Math.min(1, (amplitudeDb - floorDb) / -floorDb));
      for (let b = 0; b < BAND_COUNT; b++) {
        const geometry = bandGeometry[b];
        if (!geometry || geometry.height <= 0) continue;
        const bandAmp = Math.max(0, visibleAmplitude - b * 0.1) * (1 + b * 0.15);
        const intensity = Math.min(1, bandAmp);
        if (intensity < 0.02) continue;
        const r = Math.round(intensity * 255);
        const g = Math.round(Math.max(0, (1 - intensity) * 200));
        const bv = Math.round((1 - intensity) * 180);
        cells.push({ x: i, y: 5 + geometry.y, width: Math.min(colWidth, visibleEnd - i),
          height: geometry.height, color: `rgba(${r},${g},${bv},${intensity * 0.85})` });
      }
    }
    shapes.push(<Shape key="spectral" name="clip-spectral-preview" listening={false}
      perfectDrawEnabled={false} sceneFunc={(context) => {
        for (const cell of cells) {
          context.setAttr("fillStyle", cell.color);
          context.fillRect(cell.x, cell.y, cell.width, cell.height);
        }
      }} />);
    return shapes;
  };

  const generatePreviewWaveformPoints = (): React.ReactNode[] => {
    if (!previewWaveformData || previewWaveformData.length === 0 || !clip.sourceLength) return [];
    const numChannels = previewWaveformData[0]?.channels?.length || 1;
    const waveforms: React.ReactNode[] = [];
    const visibleStart = visibleStartPx;
    const visibleEnd = Math.min(Math.ceil(width), visibleEndPx);
    if (visibleEnd <= visibleStart) return [];

    for (let ch = 0; ch < numChannels; ch += 1) {
      const points = new Array<number>(Math.ceil(visibleEnd - visibleStart) * 4);
      let pointCount = 0;
      const channelHeight = waveformHeight / numChannels;
      const channelY = clipY + 5 + ch * channelHeight;
      const centerY = channelY
        + channelHeight / 2
        + waveformScaleView.verticalOffset * (channelHeight / 2 - 2);
      const halfHeight = channelHeight / 2 - 2;
      for (let i = visibleStart; i < visibleEnd; i += 1) {
        const sourceDuration = Math.max(clip.sourceLength || 0, (clip.offset || 0) + clip.duration);
        const dataIndex = Math.min(previewWaveformData.length - 1,
          Math.floor(((clip.offset || 0) + i / pixelsPerSecond) / sourceDuration * previewWaveformData.length));
        const channelData = previewWaveformData[dataIndex]?.channels[ch];
        if (!channelData) continue;
        points[pointCount++] = x + i;
        points[pointCount++] = centerY - Math.max(-1, Math.min(1, channelData.max)) * halfHeight;
      }
      for (let i = visibleEnd - 1; i >= visibleStart; i -= 1) {
        const sourceDuration = Math.max(clip.sourceLength || 0, (clip.offset || 0) + clip.duration);
        const dataIndex = Math.min(previewWaveformData.length - 1,
          Math.floor(((clip.offset || 0) + i / pixelsPerSecond) / sourceDuration * previewWaveformData.length));
        const channelData = previewWaveformData[dataIndex]?.channels[ch];
        if (!channelData) continue;
        points[pointCount++] = x + i;
        points[pointCount++] = centerY - Math.max(-1, Math.min(1, channelData.min)) * halfHeight;
      }
      points.length = pointCount;
      if (pointCount > 0) {
        waveforms.push(
          <Line
            key={`preview-waveform-${clip.id}-ch${ch}`}
            perfectDrawEnabled={false}
            points={points}
            fill={clip.color || trackColor}
            opacity={0.38}
            closed
            stroke={clip.color || trackColor}
            strokeWidth={1}
            listening={false}
          />,
        );
      }
    }
    return waveforms;
  };


  const shapes = waveformData
    ? (isSpectral ? generateSpectralView() : generateWaveformPoints())
    : generatePreviewWaveformPoints();
  return <>
    {shapes.length ? shapes : <Text x={visibleStartPx + 8} y={clipHeight / 2 - 5}
      text="Loading waveform?" fontSize={10} fill="#9ca3af" listening={false} />}
  </>;
});

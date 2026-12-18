import { waveformValue, type WaveformData } from "../utils/waveformData";
import React, { memo } from "react";
import { Line, Shape, Text } from "react-konva";
import type { AudioClip } from "../store/useDAWStore";
import type { WaveformPeak } from "../services/NativeBridge";
import { buildWaveformGeometry, traceWaveformPolygon } from "../utils/waveformGeometry";
import { computeSpectrogramBandGeometry, type TimelineVerticalScaleView } from "../utils/contextWheelBehaviors";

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
export const TimelineWaveform = memo(function TimelineWaveform({
  clip, width, clipHeight, trackColor, trackWaveformZoom, pixelsPerSecond,
  fileSR, cacheSpp, alignedStartSample, peakScale, waveformData,
  previewWaveformData, waveformScaleView, visibleStartPx, visibleEndPx, isSpectral,
}: WaveformProps) {
  const x = 0, clipY = 0;
  const waveformHeight = Math.max(8, clipHeight - 10);
  const generateWaveformPoints = (): React.ReactNode[] => {
    if (!waveformData) return [];
    const polygons = buildWaveformGeometry({ clip, width, clipHeight, trackWaveformZoom, pixelsPerSecond,
      fileSR, cacheSpp, alignedStartSample, peakScale, waveformData,
      verticalOffset: waveformScaleView.verticalOffset, visibleStartPx, visibleEndPx });
    const color = clip.color || trackColor;
    return polygons.map((polygon, channel) => <Shape key={`waveform-${clip.id}-ch${channel}`}
      name="clip-waveform" width={width} height={clipHeight} perfectDrawEnabled={false}
      fill={color} stroke={color} strokeWidth={1} opacity={0.6} lineCap="round" lineJoin="round" listening={false}
      sceneFunc={(context, shape) => {
        context.beginPath(); traceWaveformPolygon(context, polygon); context.closePath(); context.fillStrokeShape(shape);
      }} />);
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

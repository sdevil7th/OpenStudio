import type { ModelSetupTarget } from "../../services/aiSetup";
import { normalizeAccessibility, writeAccessibilityPreferences, type MotionPreference } from "../../utils/accessibilityPreferences";
/**
 * UI State actions — modal toggles, panel visibility, display settings.
 * These are pure state setters with no backend interaction.
 */

import {
  DEFAULT_AI_MUSIC_MODEL_ID,
  type AIWorkflowId,
  type AiMusicModelId,
  getAIModelsForWorkflow,
  getDefaultWorkflowParams,
  mergeWorkflowParams,
  resolveAiMusicModelId,
} from "../../data/aiWorkflows";

// Zustand's `set` accepts partial state or updater functions. We type it loosely here
// because the extracted actions are spread into the store, which enforces the real types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SetFn = (...args: any[]) => void;

export const uiStateActions = (set: SetFn) => ({
  setMixerHeight: (height: number, persist = true) => {
    if (!Number.isFinite(height)) return;
    const mixerHeight = Math.max(96, Math.min(1200, Math.round(height)));
    set({ mixerHeight });
    if (persist) {
      try { if (typeof localStorage !== "undefined") localStorage.setItem("openstudio_mixerHeight", JSON.stringify(mixerHeight)); }
      catch { /* An unavailable preference store must not interrupt resizing. */ }
    }
  },
  toggleMixer: () => set((state: any) => ({ showMixer: !state.showMixer })),
  toggleMasterTrackInTCP: () => set((state: any) => ({ showMasterTrackInTCP: !state.showMasterTrackInTCP })),
  openSettings: () => set({ showSettings: true }),
  closeSettings: () => set({ showSettings: false }),
  openProjectSettings: () => set({ showProjectSettings: true }),
  closeProjectSettings: () => set({ showProjectSettings: false }),
  openRenderModal: () => set({ showRenderModal: true }),
  closeRenderModal: () => set({ showRenderModal: false }),
  openPluginBrowser: (trackId: string) =>
    set({ showPluginBrowser: true, pluginBrowserTrackId: trackId }),
  closePluginBrowser: () =>
    set({ showPluginBrowser: false, pluginBrowserTrackId: null }),
  openEnvelopeManager: (trackId: string) =>
    set({ showEnvelopeManager: true, envelopeManagerTrackId: trackId }),
  closeEnvelopeManager: () =>
    set({ showEnvelopeManager: false, envelopeManagerTrackId: null }),
  openChannelStripEQ: (trackId: string) =>
    set({ showChannelStripEQ: true, channelStripEQTrackId: trackId }),
  closeChannelStripEQ: () =>
    set({ showChannelStripEQ: false, channelStripEQTrackId: null }),
  openTrackRouting: (trackId: string) =>
    set({ showTrackRouting: true, trackRoutingTrackId: trackId }),
  closeTrackRouting: () =>
    set({ showTrackRouting: false, trackRoutingTrackId: null }),
  toggleVirtualKeyboard: () =>
    set((state: any) => ({ showVirtualKeyboard: !state.showVirtualKeyboard })),
  toggleUndoHistory: () =>
    set((state: any) => ({ showUndoHistory: !state.showUndoHistory })),
  toggleCommandPalette: () =>
    set((state: any) => ({ showCommandPalette: !state.showCommandPalette })),
  toggleCustomActions: () => set((state: any) => ({ showCustomActions: !state.showCustomActions })),
  toggleRegionMarkerManager: () =>
    set((state: any) => ({ showRegionMarkerManager: !state.showRegionMarkerManager })),
  toggleClipProperties: () =>
    set((state: any) => ({ showClipProperties: !state.showClipProperties })),
  toggleBigClock: () =>
    set((state: any) => ({ showBigClock: !state.showBigClock })),
  toggleBigClockFormat: () =>
    set((state: any) => ({ bigClockFormat: state.bigClockFormat === "time" ? "beats" : "time" })),
  toggleKeyboardShortcuts: () =>
    set((state: any) => ({ showKeyboardShortcuts: !state.showKeyboardShortcuts })),
  toggleContextualHelp: () =>
    set((state: any) => ({ showContextualHelp: !state.showContextualHelp })),
  toggleGettingStarted: () =>
    set((state: any) => ({ showGettingStarted: !state.showGettingStarted })),
  togglePreferences: () =>
    set((state: any) => ({ showPreferences: !state.showPreferences })),
  toggleScriptConsole: () =>
    set((state: any) => ({ showScriptConsole: !state.showScriptConsole })),
  openAiToolsSetup: (requestedFeature?: "stemSeparation" | "audioGeneration" | ModelSetupTarget, modelId?: AiMusicModelId, variant: "original" | "int8" = "original") =>
    set({ showAiToolsSetup: true, aiToolsSetupRequestedFeature: requestedFeature ?? null,
      aiToolsSetupRequestedModelId: requestedFeature === "audioGeneration" && modelId ? resolveAiMusicModelId(modelId) : null,
      aiToolsSetupRequestedModelVariant: variant }),
  closeAiToolsSetup: () => set((state: { modelSetupRevision: number }) => ({
    showAiToolsSetup: false, aiToolsSetupRequestedFeature: null, aiToolsSetupRequestedModelId: null,
    aiToolsSetupRequestedModelVariant: "original", modelSetupRevision: state.modelSetupRevision + 1,
  })),
  openStemSeparation: (trackId: string, clipId: string, name: string, duration: number) =>
    set({ showStemSeparation: true, stemSepTrackId: trackId, stemSepClipId: clipId, stemSepClipName: name, stemSepClipDuration: duration }),
  openInterchange: (mode: "import" | "export") => set({ showInterchange: true, interchangeMode: mode }),
  closeInterchange: () => set({ showInterchange: false }),
  openStemHistory: () => set({ showStemSeparation: true, stemSepTrackId: null, stemSepClipId: null, stemSepClipName: "", stemSepClipDuration: 0 }),
  closeStemSeparation: () =>
    set({ showStemSeparation: false, stemSepTrackId: null, stemSepClipId: null, stemSepClipName: "", stemSepClipDuration: 0 }),
  reopenStemSeparation: () =>
    set((state: any) =>
      state.stemSepTrackId && state.stemSepClipId
        ? { showStemSeparation: true }
        : {}
    ),
  openAIClipGeneration: (
    trackId: string,
    clipId: string,
    workflowId: AIWorkflowId,
    modelId?: AiMusicModelId,
  ) => {
    const supportedModels = getAIModelsForWorkflow(workflowId);
    const requestedModelId = resolveAiMusicModelId(modelId);
    const resolvedModelId = supportedModels.some((model) => model.id === requestedModelId)
      ? requestedModelId
      : supportedModels[0]?.id ?? DEFAULT_AI_MUSIC_MODEL_ID;
    set({
      showAIClipGeneration: true,
      aiClipGenerationTrackId: trackId,
      aiClipGenerationClipId: clipId,
      aiClipGenerationWorkflowId: workflowId,
      aiClipGenerationModelId: resolvedModelId,
      aiClipGenerationParams: getDefaultWorkflowParams(workflowId, resolvedModelId),
      aiClipGenerationRange: null,
      aiClipGenerationError: "",
    });
  },
  closeAIClipGeneration: () =>
    set({
      showAIClipGeneration: false,
      aiClipGenerationTrackId: null,
      aiClipGenerationClipId: null,
      aiClipGenerationWorkflowId: null,
      aiClipGenerationModelId: DEFAULT_AI_MUSIC_MODEL_ID,
      aiClipGenerationParams: {},
      aiClipGenerationRange: null,
      aiClipGenerationError: "",
    }),
  setAIClipGenerationModel: (modelId: AiMusicModelId) =>
    set((state: any) => {
      const workflowId = state.aiClipGenerationWorkflowId as AIWorkflowId | null;
      const resolvedModelId = resolveAiMusicModelId(modelId);
      return {
        aiClipGenerationModelId: resolvedModelId,
        aiClipGenerationParams: workflowId
          ? mergeWorkflowParams(workflowId, { ...getDefaultWorkflowParams(workflowId, resolvedModelId),
            useArrangementContext: state.aiClipGenerationParams.useArrangementContext }, resolvedModelId)
          : {},
        aiClipGenerationError: "",
      };
    }),
  setAIClipGenerationParams: (params: Record<string, unknown>) =>
    set({ aiClipGenerationParams: params, aiClipGenerationError: "" }),
  setAIClipGenerationRange: (range: { start: number; end: number } | null) =>
    set({ aiClipGenerationRange: range }),
  setAIClipGenerationError: (error: string) =>
    set({ aiClipGenerationError: error }),
  toggleMediaExplorer: () =>
    set((state: any) => ({ showMediaExplorer: !state.showMediaExplorer })),
  toggleCleanProject: () =>
    set((state: any) => ({ showCleanProject: !state.showCleanProject })),
  toggleBatchConverter: () =>
    set((state: any) => ({ showBatchConverter: !state.showBatchConverter })),
  toggleCrossfadeEditor: () =>
    set((state: any) => ({ showCrossfadeEditor: !state.showCrossfadeEditor })),
  toggleThemeEditor: () =>
    set((state: any) => ({ showThemeEditor: !state.showThemeEditor })),
  toggleVideoWindow: () =>
    set((state: any) => ({ showVideoWindow: !state.showVideoWindow })),
  toggleScriptEditor: () =>
    set((state: any) => ({ showScriptEditor: !state.showScriptEditor })),
  toggleToolbarEditor: () =>
    set((state: any) => ({ showToolbarEditor: !state.showToolbarEditor })),
  toggleDDPExport: () =>
    set((state: any) => ({ showDDPExport: !state.showDDPExport })),
  toggleClipLauncher: () =>
    set((state: any) => ({ showClipLauncher: !state.showClipLauncher })),
  toggleTimecodeSettings: () =>
    set((state: any) => ({ showTimecodeSettings: !state.showTimecodeSettings })),
  toggleMissingMedia: () =>
    set((state: any) => ({ showMissingMedia: !state.showMissingMedia })),
  toggleProjectCompare: () =>
    set((state: any) => ({ showProjectCompare: !state.showProjectCompare })),
  toggleCrosshair: () =>
    set((state: any) => ({ showCrosshair: !state.showCrosshair })),
  toggleLoudnessMeter: () =>
    set((state: any) => ({ showLoudnessMeter: !state.showLoudnessMeter })),
  togglePhaseCorrelation: () =>
    set((state: any) => ({ showPhaseCorrelation: !state.showPhaseCorrelation })),
  toggleProjectTemplates: () =>
    set((state: any) => ({ showProjectTemplates: !state.showProjectTemplates })),
  toggleRegionRenderMatrix: () =>
    set((state: any) => ({ showRegionRenderMatrix: !state.showRegionRenderMatrix })),
  toggleMediaPool: () =>
    set((state: any) => ({ showMediaPool: !state.showMediaPool })),
  toggleLinked: () =>
    set((state: any) => ({ showLinked: !state.showLinked })),
  toggleRenderQueue: () =>
    set((state: any) => ({ showRenderQueue: !state.showRenderQueue })),
  setTimecodeMode: (mode: "time" | "beats" | "smpte") =>
    set({ timecodeMode: mode }),
  setSmpteFrameRate: (fps: 24 | 25 | 29.97 | 30) =>
    set({ smpteFrameRate: fps }),
  setUIFontScale: (scale: number) => set((state:any)=>{
    const preferences=normalizeAccessibility({fontScale:scale,motion:state.motionPreference,comfortableControls:state.comfortableControls});
    writeAccessibilityPreferences(preferences);return {uiFontScale:preferences.fontScale};
  }),
  setAccessibilityOptions: (updates:Partial<{motionPreference:MotionPreference;comfortableControls:boolean}>)=>set((state:any)=>{
    const next={...state,...updates},preferences=normalizeAccessibility({fontScale:state.uiFontScale,motion:next.motionPreference,comfortableControls:next.comfortableControls});
    writeAccessibilityPreferences(preferences);return {motionPreference:preferences.motion,comfortableControls:preferences.comfortableControls};
  }),
  toggleWorkspaceNavigator:()=>set((state:any)=>({showWorkspaceNavigator:!state.showWorkspaceNavigator})),
  toggleAIHistory:()=>set((state:any)=>({showAIHistory:!state.showAIHistory})),
  toggleLocalAssistant:()=>set((state:any)=>({showLocalAssistant:!state.showLocalAssistant})),
  toggleStarterLibrary:()=>set((state:any)=>({showStarterLibrary:!state.showStarterLibrary})),
});

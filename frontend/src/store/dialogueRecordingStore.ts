import { create } from "zustand";

interface DialogueRecordingStatus {
  active: boolean;
  cueId: string;
  phase: string;
  error: string;
}

export const useDialogueRecording = create<DialogueRecordingStatus>(() => ({
  active: false, cueId: "", phase: "", error: "",
}));

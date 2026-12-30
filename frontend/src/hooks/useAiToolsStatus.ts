import { useShallow } from "zustand/react/shallow";
import { useDAWStore } from "../store/useDAWStore";

export function useAiToolsStatus() {
  const { status, loading, refresh, install, cancel, openAiToolsSetup } = useDAWStore(useShallow(state => ({
    status: state.aiToolsStatus, loading: state.aiToolsStatusLoading, refresh: state.refreshAiToolsStatus,
    install: state.installAiTools, cancel: state.cancelAiToolsInstall, openAiToolsSetup: state.openAiToolsSetup,
  })));

  const openHelp = async () => {
    openAiToolsSetup();
  };

  return {
    status,
    loading,
    refresh,
    install,
    cancel,
    openHelp,
  };
}

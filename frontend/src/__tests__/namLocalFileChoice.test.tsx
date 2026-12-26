import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import {
  NAMRackSourceFlowDesignPort,
  type NAMSourceFlowDesignConfig,
} from "../components/NAMRackDesignPort";

const localAmp: NAMSourceFlowDesignConfig = {
  boardId: "11-tone-library-amp-flow", mode: "amp", originId: "amp", originLabel: "Amp",
  sourceMode: "local", sourceLabel: "Capture Library", targetSlot: "amp", targetLabel: "Amp",
  returnLabel: "Back to Amp", authState: "offline", authTitle: "Offline", authDetail: "Offline",
  searchLabel: "Search captures", searchText: "", searchAction: "Search", query: "",
  tabs: ["Browse"], activeTab: 0, filters: [{ id: "local", label: "Local .nam", active: true }],
  sortValue: "recent", sortOptions: [], targets: [], localTitle: "Local files", localDetail: "",
  feedTitle: "Captures", sortLabel: "Sort", viewLabel: "Results", results: [], resultCount: 0,
  detailEyebrow: "Capture", selectedName: "", selectedMeta: "", selectedAvailable: false,
  selectedTags: [], selectedStats: [], detailMeta: [], previewBody: "", controlAssetIds: [],
  previewText: "", actions: [], statusTitle: "Audition route", route: "Amp", statusDetail: "",
  emptyTitle: "Choose a local NAM capture", emptyBody: "Open a .nam file from this computer.",
  emptyAction: { id: "load-local-nam", label: "Choose Local .nam…", primary: true },
  loading: true, busy: true,
};

it("keeps the local file chooser available during catalog loading", () => {
  const render = (actionBusy: boolean) => renderToStaticMarkup(
    <NAMRackSourceFlowDesignPort config={{ ...localAmp, actionBusy }} onAction={() => undefined} />,
  );
  const chooseLocal = /<button\b[^>]*>Choose Local \.nam…<\/button>/u;
  const ready = render(false);
  expect(ready).toMatch(chooseLocal);
  expect(ready.match(chooseLocal)?.[0]).not.toContain("disabled");
  expect(ready).not.toContain('aria-label="Loading more tones"');
  expect(render(true).match(chooseLocal)?.[0]).toContain('disabled=""');
});

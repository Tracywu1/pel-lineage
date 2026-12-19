import type { CameraState } from "@pel/graph-engine";
import { create } from "zustand";
import type { ClubFilterMode, ClubFocusDirection } from "@/adapters/pel-graph-adapter";

export type ArenaViewMode = "timeline" | "teammates";

export interface CanvasStoreState {
  activeView: ArenaViewMode;
  focusedPlayerId: string | null;
  focusedFranchiseId: string | null;
  clubFocusDirection: ClubFocusDirection;
  collapseToFocusedLanes: boolean;
  selectedTransferId: number | null;
  camera: CameraState;
  filterOnlyTopBid: boolean;
  showStaffTransfers: boolean;
  optimizeLaneOrder: boolean;
  selectedSeasonCodes: string[];
  selectedFranchiseIds: string[];
  clubFilterMode: ClubFilterMode;
  minimapCollapsed: boolean;
  isCommandOpen: boolean;

  // Teammate relationship graph view state
  teammateFocusedPlayerId: string | null;
  teammateFocusedFranchiseId: string | null;
  teammateSelectedEdgeId: string | null;
  teammateMinSharedSeasons: 1 | 2 | 3;
  teammateSelectedSeasonCodes: string[];
  teammateSelectedFranchiseIds: string[];
  teammateEgoMode: boolean;
  pathSourcePlayerId: string | null;
  pathTargetPlayerId: string | null;

  setActiveView: (view: ArenaViewMode) => void;
  focusPlayer: (playerId: string) => void;
  focusFranchise: (franchiseId: string) => void;
  setFocusedFranchise: (franchiseId: string) => void;
  setClubFocusDirection: (direction: ClubFocusDirection) => void;
  setCollapseToFocusedLanes: (value: boolean) => void;
  selectTransfer: (transferId: number, playerId: string) => void;
  toggleSelectTransfer: (transferId: number, playerId: string) => void;
  clearFocus: () => void;
  setCamera: (camera: CameraState) => void;
  setFilterOnlyTopBid: (value: boolean) => void;
  setShowStaffTransfers: (value: boolean) => void;
  setOptimizeLaneOrder: (value: boolean) => void;
  toggleSeasonFilter: (seasonCode: string) => void;
  soloSeasonFilter: (seasonCode: string) => void;
  clearSeasonFilter: () => void;
  toggleFranchiseFilter: (franchiseId: string) => void;
  setClubFilterMode: (mode: ClubFilterMode) => void;
  clearFranchiseFilter: () => void;
  resetTimelineFilters: () => void;
  setMinimapCollapsed: (value: boolean) => void;
  setCommandOpen: (open: boolean) => void;

  focusTeammatePlayer: (playerId: string) => void;
  focusTeammateFranchise: (franchiseId: string) => void;
  selectTeammateEdge: (edgeId: string) => void;
  setTeammateMinSharedSeasons: (minSeasons: 1 | 2 | 3) => void;
  toggleTeammateSeason: (seasonCode: string) => void;
  clearTeammateSeasons: () => void;
  toggleTeammateFranchise: (franchiseId: string) => void;
  clearTeammateFranchises: () => void;
  setTeammateEgoMode: (enabled: boolean) => void;
  resetTeammateFilters: () => void;
  setPathSourcePlayer: (playerId: string | null) => void;
  setPathTargetPlayer: (playerId: string | null) => void;
  swapPathPlayers: () => void;
  clearPath: () => void;
  clearTeammateFocus: () => void;
}

export const useCanvasStore = create<CanvasStoreState>((set) => ({
  activeView: "timeline",
  focusedPlayerId: null,
  focusedFranchiseId: null,
  clubFocusDirection: "all",
  collapseToFocusedLanes: false,
  selectedTransferId: null,
  camera: { x: 0, y: 0, zoom: 1 },
  filterOnlyTopBid: false,
  showStaffTransfers: false,
  optimizeLaneOrder: true,
  selectedSeasonCodes: [],
  selectedFranchiseIds: [],
  clubFilterMode: "involving",
  minimapCollapsed: true,
  isCommandOpen: false,

  teammateFocusedPlayerId: null,
  teammateFocusedFranchiseId: null,
  teammateSelectedEdgeId: null,
  teammateMinSharedSeasons: 2,
  teammateSelectedSeasonCodes: [],
  teammateSelectedFranchiseIds: [],
  teammateEgoMode: false,
  pathSourcePlayerId: null,
  pathTargetPlayerId: null,

  setActiveView: (activeView) => set({ activeView }),

  focusPlayer: (playerId) =>
    set({
      focusedPlayerId: playerId,
      focusedFranchiseId: null,
      clubFocusDirection: "all",
      selectedTransferId: null,
    }),

  focusFranchise: (franchiseId) =>
    set((state) => {
      if (state.focusedFranchiseId === franchiseId && state.focusedPlayerId === null) {
        return {
          focusedPlayerId: null,
          focusedFranchiseId: null,
          clubFocusDirection: "all",
          collapseToFocusedLanes: false,
          selectedTransferId: null,
        };
      }
      return {
        focusedPlayerId: null,
        focusedFranchiseId: franchiseId,
        clubFocusDirection: "all",
        collapseToFocusedLanes: false,
        selectedTransferId: null,
      };
    }),

  setFocusedFranchise: (franchiseId) =>
    set({
      focusedPlayerId: null,
      focusedFranchiseId: franchiseId,
      clubFocusDirection: "all",
      collapseToFocusedLanes: false,
      selectedTransferId: null,
    }),

  setClubFocusDirection: (clubFocusDirection) => set({ clubFocusDirection }),

  setCollapseToFocusedLanes: (collapseToFocusedLanes) => set({ collapseToFocusedLanes }),

  selectTransfer: (transferId, playerId) =>
    set({
      selectedTransferId: transferId,
      focusedPlayerId: playerId,
      focusedFranchiseId: null,
      clubFocusDirection: "all",
    }),

  toggleSelectTransfer: (transferId, playerId) =>
    set((state) => {
      if (state.selectedTransferId === transferId && state.focusedPlayerId === playerId) {
        return {
          selectedTransferId: null,
          focusedPlayerId: playerId,
          focusedFranchiseId: null,
          clubFocusDirection: "all",
        };
      }
      return {
        selectedTransferId: transferId,
        focusedPlayerId: playerId,
        focusedFranchiseId: null,
        clubFocusDirection: "all",
      };
    }),

  clearFocus: () =>
    set({
      focusedPlayerId: null,
      focusedFranchiseId: null,
      clubFocusDirection: "all",
      collapseToFocusedLanes: false,
      selectedTransferId: null,
    }),

  setCamera: (camera) => set({ camera }),

  setFilterOnlyTopBid: (filterOnlyTopBid) => set({ filterOnlyTopBid }),

  setShowStaffTransfers: (showStaffTransfers) => set({ showStaffTransfers }),

  setOptimizeLaneOrder: (optimizeLaneOrder) => set({ optimizeLaneOrder }),

  toggleSeasonFilter: (seasonCode) =>
    set((state) => {
      const exists = state.selectedSeasonCodes.includes(seasonCode);
      const next = exists
        ? state.selectedSeasonCodes.filter((code) => code !== seasonCode)
        : [...state.selectedSeasonCodes, seasonCode];
      return { selectedSeasonCodes: next };
    }),

  soloSeasonFilter: (seasonCode) =>
    set((state) => {
      if (state.selectedSeasonCodes.length === 1 && state.selectedSeasonCodes[0] === seasonCode) {
        return { selectedSeasonCodes: [] };
      }
      return { selectedSeasonCodes: [seasonCode] };
    }),

  clearSeasonFilter: () => set({ selectedSeasonCodes: [] }),

  toggleFranchiseFilter: (franchiseId) =>
    set((state) => {
      const exists = state.selectedFranchiseIds.includes(franchiseId);
      const next = exists
        ? state.selectedFranchiseIds.filter((id) => id !== franchiseId)
        : [...state.selectedFranchiseIds, franchiseId];
      return {
        selectedFranchiseIds: next,
        clubFilterMode: next.length < 2 ? "involving" : state.clubFilterMode,
      };
    }),

  setClubFilterMode: (clubFilterMode) => set({ clubFilterMode }),

  clearFranchiseFilter: () =>
    set({
      selectedFranchiseIds: [],
      clubFilterMode: "involving",
    }),

  resetTimelineFilters: () =>
    set({
      selectedSeasonCodes: [],
      selectedFranchiseIds: [],
      clubFilterMode: "involving",
      filterOnlyTopBid: false,
      collapseToFocusedLanes: false,
    }),

  setMinimapCollapsed: (minimapCollapsed) => set({ minimapCollapsed }),

  setCommandOpen: (isCommandOpen) => set({ isCommandOpen }),

  focusTeammatePlayer: (playerId) =>
    set({
      teammateFocusedPlayerId: playerId,
      teammateFocusedFranchiseId: null,
      teammateSelectedEdgeId: null,
    }),

  focusTeammateFranchise: (franchiseId) =>
    set((state) => {
      if (
        state.teammateFocusedFranchiseId === franchiseId &&
        state.teammateFocusedPlayerId === null &&
        state.teammateSelectedEdgeId === null
      ) {
        return {
          teammateFocusedPlayerId: null,
          teammateFocusedFranchiseId: null,
          teammateSelectedEdgeId: null,
          teammateEgoMode: false,
        };
      }
      return {
        teammateFocusedPlayerId: null,
        teammateFocusedFranchiseId: franchiseId,
        teammateSelectedEdgeId: null,
        teammateEgoMode: false,
      };
    }),

  selectTeammateEdge: (edgeId) =>
    set({
      teammateSelectedEdgeId: edgeId,
      teammateFocusedPlayerId: null,
      teammateFocusedFranchiseId: null,
      teammateEgoMode: false,
    }),

  setTeammateMinSharedSeasons: (teammateMinSharedSeasons) => set({ teammateMinSharedSeasons }),

  toggleTeammateSeason: (seasonCode) =>
    set((state) => {
      const exists = state.teammateSelectedSeasonCodes.includes(seasonCode);
      return {
        teammateSelectedSeasonCodes: exists
          ? state.teammateSelectedSeasonCodes.filter((c) => c !== seasonCode)
          : [...state.teammateSelectedSeasonCodes, seasonCode],
      };
    }),

  clearTeammateSeasons: () => set({ teammateSelectedSeasonCodes: [] }),

  toggleTeammateFranchise: (franchiseId) =>
    set((state) => {
      const exists = state.teammateSelectedFranchiseIds.includes(franchiseId);
      return {
        teammateSelectedFranchiseIds: exists
          ? state.teammateSelectedFranchiseIds.filter((id) => id !== franchiseId)
          : [...state.teammateSelectedFranchiseIds, franchiseId],
      };
    }),

  clearTeammateFranchises: () => set({ teammateSelectedFranchiseIds: [] }),

  setTeammateEgoMode: (teammateEgoMode) => set({ teammateEgoMode }),

  resetTeammateFilters: () =>
    set({
      teammateMinSharedSeasons: 2,
      teammateSelectedSeasonCodes: [],
      teammateSelectedFranchiseIds: [],
      teammateEgoMode: false,
    }),

  setPathSourcePlayer: (pathSourcePlayerId) => set({ pathSourcePlayerId }),

  setPathTargetPlayer: (pathTargetPlayerId) => set({ pathTargetPlayerId }),

  swapPathPlayers: () =>
    set((state) => ({
      pathSourcePlayerId: state.pathTargetPlayerId,
      pathTargetPlayerId: state.pathSourcePlayerId,
    })),

  clearPath: () =>
    set({
      pathSourcePlayerId: null,
      pathTargetPlayerId: null,
    }),

  clearTeammateFocus: () =>
    set({
      teammateFocusedPlayerId: null,
      teammateFocusedFranchiseId: null,
      teammateSelectedEdgeId: null,
      teammateEgoMode: false,
    }),
}));

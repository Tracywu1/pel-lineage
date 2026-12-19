import type { CameraState, ClubFilterMode, ClubFocusDirection } from "@pel/graph-engine";
import { create } from "zustand";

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
        };
      }
      return {
        teammateFocusedPlayerId: null,
        teammateFocusedFranchiseId: franchiseId,
        teammateSelectedEdgeId: null,
      };
    }),

  selectTeammateEdge: (edgeId) =>
    set({
      teammateSelectedEdgeId: edgeId,
      teammateFocusedPlayerId: null,
      teammateFocusedFranchiseId: null,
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
    }),
}));

import type { CameraState } from "@pel/graph-engine";
import { create } from "zustand";

export type ArenaViewMode = "timeline" | "teammates";

export interface CanvasStoreState {
  activeView: ArenaViewMode;
  focusedPlayerId: string | null;
  focusedFranchiseId: string | null;
  selectedTransferId: number | null;
  camera: CameraState;
  filterOnlyTopBid: boolean;
  showStaffTransfers: boolean;
  optimizeLaneOrder: boolean;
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
  selectTransfer: (transferId: number, playerId: string) => void;
  clearFocus: () => void;
  setCamera: (camera: CameraState) => void;
  setFilterOnlyTopBid: (value: boolean) => void;
  setShowStaffTransfers: (value: boolean) => void;
  setOptimizeLaneOrder: (value: boolean) => void;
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
  selectedTransferId: null,
  camera: { x: 0, y: 0, zoom: 1 },
  filterOnlyTopBid: false,
  showStaffTransfers: false,
  optimizeLaneOrder: true,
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
      selectedTransferId: null,
    }),

  focusFranchise: (franchiseId) =>
    set((state) => {
      if (state.focusedFranchiseId === franchiseId && state.focusedPlayerId === null) {
        return {
          focusedPlayerId: null,
          focusedFranchiseId: null,
          selectedTransferId: null,
        };
      }
      return {
        focusedPlayerId: null,
        focusedFranchiseId: franchiseId,
        selectedTransferId: null,
      };
    }),

  setFocusedFranchise: (franchiseId) =>
    set({
      focusedPlayerId: null,
      focusedFranchiseId: franchiseId,
      selectedTransferId: null,
    }),

  selectTransfer: (transferId, playerId) =>
    set({
      selectedTransferId: transferId,
      focusedPlayerId: playerId,
      focusedFranchiseId: null,
    }),

  clearFocus: () =>
    set({
      focusedPlayerId: null,
      focusedFranchiseId: null,
      selectedTransferId: null,
    }),

  setCamera: (camera) => set({ camera }),

  setFilterOnlyTopBid: (filterOnlyTopBid) => set({ filterOnlyTopBid }),

  setShowStaffTransfers: (showStaffTransfers) => set({ showStaffTransfers }),

  setOptimizeLaneOrder: (optimizeLaneOrder) => set({ optimizeLaneOrder }),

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

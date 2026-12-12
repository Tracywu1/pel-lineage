import type { CameraState } from "@pel/graph-engine";
import { create } from "zustand";

export interface CanvasStoreState {
  focusedPlayerId: string | null;
  focusedFranchiseId: string | null;
  selectedTransferId: number | null;
  camera: CameraState;
  filterOnlyTopBid: boolean;
  showStaffTransfers: boolean;
  optimizeLaneOrder: boolean;
  minimapCollapsed: boolean;
  isCommandOpen: boolean;

  focusPlayer: (playerId: string) => void;
  focusFranchise: (franchiseId: string) => void;
  selectTransfer: (transferId: number, playerId: string) => void;
  clearFocus: () => void;
  setCamera: (camera: CameraState) => void;
  setFilterOnlyTopBid: (value: boolean) => void;
  setShowStaffTransfers: (value: boolean) => void;
  setOptimizeLaneOrder: (value: boolean) => void;
  setMinimapCollapsed: (value: boolean) => void;
  setCommandOpen: (open: boolean) => void;
}

export const useCanvasStore = create<CanvasStoreState>((set) => ({
  focusedPlayerId: null,
  focusedFranchiseId: null,
  selectedTransferId: null,
  camera: { x: 0, y: 0, zoom: 1 },
  filterOnlyTopBid: false,
  showStaffTransfers: false,
  optimizeLaneOrder: true,
  minimapCollapsed: false,
  isCommandOpen: false,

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
}));

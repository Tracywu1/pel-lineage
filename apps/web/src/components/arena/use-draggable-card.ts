"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

export interface DragOffset {
  x: number;
  y: number;
}

interface UseDraggableCardOptions {
  cardRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  margin?: number;
}

interface ActiveDragState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  originOffsetX: number;
  originOffsetY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const INTERACTIVE_SELECTOR =
  "a, button:not([data-drag-handle='true']), input, select, textarea, [data-no-drag='true']";

function clamp(value: number, min: number, max: number): number {
  if (min > max) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

function computeViewportBounds(el: HTMLElement, currentOffset: DragOffset, margin: number) {
  const rect = el.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const baseLeft = rect.left - currentOffset.x;
  const baseTop = rect.top - currentOffset.y;
  const minX = margin - baseLeft;
  const maxX = Math.max(minX, viewportWidth - margin - rect.width - baseLeft);
  const minY = margin - baseTop;
  const maxY = Math.max(minY, viewportHeight - margin - rect.height - baseTop);
  return { minX, maxX, minY, maxY };
}

export function useDraggableCard({ cardRef, enabled, margin = 12 }: UseDraggableCardOptions) {
  const [offset, setOffset] = useState<DragOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const offsetRef = useRef<DragOffset>(offset);
  const dragStateRef = useRef<ActiveDragState | null>(null);

  const clampToViewport = useCallback(() => {
    const el = cardRef.current;
    if (!el || typeof window === "undefined") {
      return;
    }
    const current = offsetRef.current;
    const { minX, maxX, minY, maxY } = computeViewportBounds(el, current, margin);
    const nextX = Math.round(clamp(current.x, minX, maxX));
    const nextY = Math.round(clamp(current.y, minY, maxY));
    if (nextX !== current.x || nextY !== current.y) {
      const next = { x: nextX, y: nextY };
      offsetRef.current = next;
      setOffset(next);
    }
  }, [cardRef, margin]);

  useEffect(() => {
    if (!enabled) {
      dragStateRef.current = null;
      setIsDragging(false);
      return;
    }

    const el = cardRef.current;
    if (!el) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) {
        return;
      }
      if (event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const current = offsetRef.current;
      const bounds = computeViewportBounds(el, current, margin);
      dragStateRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originOffsetX: current.x,
        originOffsetY: current.y,
        ...bounds,
      };
      el.setPointerCapture(event.pointerId);
      setIsDragging(true);
    };

    const onPointerMove = (event: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      const nextX = Math.round(
        clamp(drag.originOffsetX + (event.clientX - drag.startClientX), drag.minX, drag.maxX),
      );
      const nextY = Math.round(
        clamp(drag.originOffsetY + (event.clientY - drag.startClientY), drag.minY, drag.maxY),
      );
      if (nextX !== offsetRef.current.x || nextY !== offsetRef.current.y) {
        const next = { x: nextX, y: nextY };
        offsetRef.current = next;
        setOffset(next);
      }
    };

    const finishDrag = (event: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      dragStateRef.current = null;
      if (el.hasPointerCapture(event.pointerId)) {
        el.releasePointerCapture(event.pointerId);
      }
      setIsDragging(false);
    };

    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", finishDrag);
    el.addEventListener("pointercancel", finishDrag);
    el.addEventListener("lostpointercapture", finishDrag);

    const rafId = window.requestAnimationFrame(clampToViewport);
    window.addEventListener("resize", clampToViewport);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(clampToViewport);
      observer.observe(el);
    }

    return () => {
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", finishDrag);
      el.removeEventListener("pointercancel", finishDrag);
      el.removeEventListener("lostpointercapture", finishDrag);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", clampToViewport);
      observer?.disconnect();
    };
  }, [enabled, cardRef, margin, clampToViewport]);

  const resetPosition = useCallback(() => {
    dragStateRef.current = null;
    const origin = { x: 0, y: 0 };
    offsetRef.current = origin;
    setOffset(origin);
    setIsDragging(false);
  }, []);

  const isMoved = offset.x !== 0 || offset.y !== 0;

  return {
    offset,
    isDragging,
    isMoved,
    resetPosition,
  };
}

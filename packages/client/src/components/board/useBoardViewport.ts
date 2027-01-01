import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import type { BoardData } from '@catan/shared';

interface UseBoardViewportParams {
  board: BoardData;
  previewOnly: boolean;
  legalVertices: Set<string>;
  legalCities: Set<string>;
  legalEdges: Set<string>;
}

const DEFAULT_GAME_ZOOM = 1.06;

export function useBoardViewport({
  board,
  previewOnly,
  legalVertices,
  legalCities,
  legalEdges,
}: UseBoardViewportParams) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const bounds = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const v of Object.values(board.vertices)) {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
    const pad = 104;
    return {
      x: minX - pad,
      y: minY - pad,
      w: maxX - minX + pad * 2,
      h: maxY - minY + pad * 2,
    };
  }, [board]);

  const isCompactViewport = () => typeof window !== 'undefined' && window.innerWidth <= 900;
  const fallbackPanX = previewOnly || isCompactViewport() ? 0 : Math.round((bounds.w / DEFAULT_GAME_ZOOM) * 0.08);

  const computeDefaultView = useCallback(() => {
    if (previewOnly) {
      return { zoom: 1, pan: { x: 0, y: 0 } };
    }
    const svg = svgRef.current;
    if (!svg || typeof window === 'undefined') {
      return { zoom: DEFAULT_GAME_ZOOM, pan: { x: fallbackPanX, y: 0 } };
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { zoom: DEFAULT_GAME_ZOOM, pan: { x: fallbackPanX, y: 0 } };
    }
    if (window.innerWidth <= 900) {
      return { zoom: 1.04, pan: { x: 0, y: 0 } };
    }
    const leftInsetPx =
      window.innerWidth > 1360 ? 292 : window.innerWidth > 1120 ? 276 : 260;
    const availW = Math.max(240, rect.width - leftInsetPx);
    const fullScale = Math.min(rect.width / bounds.w, rect.height / bounds.h);
    const fitScale = Math.min(availW / bounds.w, rect.height / bounds.h);
    const z = DEFAULT_GAME_ZOOM * (fitScale / fullScale);
    const effectiveScale = fullScale * z;
    const panX = Math.round(leftInsetPx / 2 / effectiveScale - (bounds.w / z) * 0.02);
    return { zoom: z, pan: { x: panX, y: 0 } };
  }, [bounds.w, bounds.h, fallbackPanX, previewOnly]);

  const [zoom, setZoom] = useState(() => (previewOnly ? 1 : DEFAULT_GAME_ZOOM));
  const [pan, setPan] = useState(() => ({ x: fallbackPanX, y: 0 }));

  const lastCompactRef = useRef<boolean>(isCompactViewport());
  useLayoutEffect(() => {
    const next = computeDefaultView();
    setZoom(next.zoom);
    setPan(next.pan);
    lastCompactRef.current = isCompactViewport();
  }, [computeDefaultView]);

  useLayoutEffect(() => {
    if (previewOnly || typeof window === 'undefined') return;
    const onResize = () => {
      const compact = isCompactViewport();
      if (compact !== lastCompactRef.current) {
        lastCompactRef.current = compact;
        const next = computeDefaultView();
        setZoom(next.zoom);
        setPan(next.pan);
      }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [computeDefaultView, previewOnly]);

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    panX: number;
    panY: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    panX: 0,
    panY: 0,
    moved: false,
  });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);
  const [hoverVertex, setHoverVertex] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);

  const recenter = useCallback(() => {
    const next = computeDefaultView();
    setZoom(next.zoom);
    setPan(next.pan);
  }, [computeDefaultView]);

  const clientToSvgCoords = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const rect = svg.getBoundingClientRect();
      const vbW = bounds.w / zoom;
      const vbH = bounds.h / zoom;
      const vbX = bounds.x + (bounds.w - vbW) / 2 - pan.x;
      const vbY = bounds.y + (bounds.h - vbH) / 2 - pan.y;
      const scaleX = rect.width / vbW;
      const scaleY = rect.height / vbH;
      const scale = Math.min(scaleX, scaleY);
      const renderedW = vbW * scale;
      const renderedH = vbH * scale;
      const offsetX = rect.left + (rect.width - renderedW) / 2;
      const offsetY = rect.top + (rect.height - renderedH) / 2;
      return {
        x: vbX + (clientX - offsetX) / scale,
        y: vbY + (clientY - offsetY) / scale,
      };
    },
    [bounds, zoom, pan],
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (previewOnly) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      pinchDistRef.current = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      dragRef.current.active = false;
      dragRef.current.moved = true;
      return;
    }

    if (activePointersRef.current.size === 1) {
      dragRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        panX: pan.x,
        panY: pan.y,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (previewOnly) return;
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinchDistRef.current !== null && pinchDistRef.current > 0) {
        const ratio = d / pinchDistRef.current;
        setZoom((z) => Math.max(0.75, Math.min(3.2, z * ratio)));
      }
      pinchDistRef.current = d;
      dragRef.current.moved = true;
      return;
    }

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      const threshold = e.pointerType === 'touch' ? 7 : 4;
      if (Math.hypot(dx, dy) > threshold) {
        dragRef.current.moved = true;
        const svg = svgRef.current;
        if (svg) {
          const rect = svg.getBoundingClientRect();
          const vbW = bounds.w / zoom;
          const vbH = bounds.h / zoom;
          const scale = Math.min(rect.width / vbW, rect.height / vbH);
          const factor = 1 / Math.max(0.001, scale);
          setPan({
            x: dragRef.current.panX + dx * factor,
            y: dragRef.current.panY + dy * factor,
          });
        }
      }
      return;
    }

    if (e.pointerType === 'touch') return;

    // Snap radius hover detection for vertices/edges (mouse/pen only)
    if (legalVertices.size > 0 || legalCities.size > 0) {
      const pt = clientToSvgCoords(e.clientX, e.clientY);
      const pool = legalVertices.size > 0 ? legalVertices : legalCities;
      let bestId: string | null = null;
      let bestDist = 26;
      for (const vId of pool) {
        const v = board.vertices[vId];
        const d = Math.hypot(pt.x - v.x, pt.y - v.y);
        if (d < bestDist) {
          bestDist = d;
          bestId = vId;
        }
      }
      setHoverVertex(bestId);
      setHoverEdge(null);
    } else if (legalEdges.size > 0) {
      const pt = clientToSvgCoords(e.clientX, e.clientY);
      let bestId: string | null = null;
      let bestDist = 24;
      for (const eId of legalEdges) {
        const [v1Id, v2Id] = board.edgeToVertices[eId];
        const v1 = board.vertices[v1Id];
        const v2 = board.vertices[v2Id];
        const mx = (v1.x + v2.x) / 2;
        const my = (v1.y + v2.y) / 2;
        const d = Math.hypot(pt.x - mx, pt.y - my);
        if (d < bestDist) {
          bestDist = d;
          bestId = eId;
        }
      }
      setHoverEdge(bestId);
      setHoverVertex(null);
    } else {
      if (hoverVertex) setHoverVertex(null);
      if (hoverEdge) setHoverEdge(null);
    }
  };

  const handlePointerUp = (e?: React.PointerEvent<SVGSVGElement>) => {
    if (e) {
      activePointersRef.current.delete(e.pointerId);
    } else {
      activePointersRef.current.clear();
    }
    if (activePointersRef.current.size < 2) {
      pinchDistRef.current = null;
    }
    if (activePointersRef.current.size === 1) {
      const remaining = Array.from(activePointersRef.current.values())[0];
      dragRef.current = {
        active: true,
        startX: remaining.x,
        startY: remaining.y,
        panX: pan.x,
        panY: pan.y,
        moved: true,
      };
      return;
    }
    dragRef.current.active = false;
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (previewOnly) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.04 : 1 / 1.04;
    setZoom((z) => Math.max(0.75, Math.min(3.2, z * factor)));
  };

  const handleTouchMove = () => {};
  const handleTouchEnd = () => {};

  const vbW = bounds.w / zoom;
  const vbH = bounds.h / zoom;
  const vbX = bounds.x + (bounds.w - vbW) / 2 - pan.x;
  const vbY = bounds.y + (bounds.h - vbH) / 2 - pan.y;

  return {
    svgRef,
    dragRef,
    hoverVertex,
    setHoverVertex,
    hoverEdge,
    setHoverEdge,
    setZoom,
    recenter,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleWheel,
    handleTouchMove,
    handleTouchEnd,
    vbX,
    vbY,
    vbW,
    vbH,
  };
}

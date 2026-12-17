/**
 * Canvas-based image region selector optimized for both iPad touch/Apple Pencil and desktop mouse.
 */
export class CanvasCropper {
  /**
   * @param {Object} options
   * @param {HTMLCanvasElement} options.canvas
   * @param {HTMLElement} options.container
   * @param {HTMLCanvasElement} [options.previewCanvas]
   * @param {(info: { hasImage: boolean, selection: {x:number,y:number,w:number,h:number}|null, imageWidth: number, imageHeight: number }) => void} [options.onChange]
   */
  constructor({ canvas, container, previewCanvas = null, onChange = null }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.container = container;
    this.previewCanvas = previewCanvas;
    this.onChange = onChange;

    this.workingCanvas = null; // Full-res rotated image
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.selection = null; // { x, y, w, h } in image pixels

    this.stageWidth = 0;
    this.stageHeight = 0;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);

    this.activePointers = new Map();
    this.dragMode = null; // 'create' | 'move' | 'resize' | 'pan' | 'pinch'
    this.dragHandle = null;
    this.dragStartStage = null;
    this.dragStartImage = null;
    this.dragStartSelection = null;
    this.dragStartPan = null;
    this.pinchStart = null;
    this.spacePressed = false;

    this._bindEvents();
    this._resizeCanvas();
  }

  _bindEvents() {
    this._resizeObserver = new ResizeObserver(() => this._resizeCanvas());
    this._resizeObserver.observe(this.container);

    this.canvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    window.addEventListener('pointermove', (e) => this._onPointerMove(e));
    window.addEventListener('pointerup', (e) => this._onPointerUp(e));
    window.addEventListener('pointercancel', (e) => this._onPointerUp(e));

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.workingCanvas) return;
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.zoomAt(this.zoom * factor, sx, sy);
      },
      { passive: false }
    );

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') this.spacePressed = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.spacePressed = false;
    });
  }

  _resizeCanvas() {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(100, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.stageWidth = w;
    this.stageHeight = h;

    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;

    this.render();
  }

  /**
   * Load an HTMLImageElement or HTMLCanvasElement as the working image.
   * @param {HTMLImageElement|HTMLCanvasElement} source
   */
  setImage(source) {
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    const offscreen = document.createElement('canvas');
    offscreen.width = w;
    offscreen.height = h;
    const octx = offscreen.getContext('2d');
    octx.drawImage(source, 0, 0, w, h);

    this.workingCanvas = offscreen;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.selection = null;

    this._resizeCanvas();
    this._emitChange();
  }

  hasImage() {
    return Boolean(this.workingCanvas);
  }

  rotate90() {
    if (!this.workingCanvas) return;
    const src = this.workingCanvas;
    const rotated = document.createElement('canvas');
    rotated.width = src.height;
    rotated.height = src.width;
    const rctx = rotated.getContext('2d');
    rctx.translate(rotated.width / 2, rotated.height / 2);
    rctx.rotate(Math.PI / 2);
    rctx.drawImage(src, -src.width / 2, -src.height / 2);

    this.workingCanvas = rotated;
    this.selection = null;
    this.resetView();
    this._emitChange();
  }

  selectAll() {
    if (!this.workingCanvas) return;
    this.selection = {
      x: 0,
      y: 0,
      w: this.workingCanvas.width,
      h: this.workingCanvas.height,
    };
    this.render();
    this._emitChange();
  }

  clearSelection() {
    if (!this.selection) return;
    this.selection = null;
    this.render();
    this._emitChange();
  }

  resetView() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.render();
  }

  zoomBy(factor) {
    if (!this.workingCanvas) return;
    this.zoomAt(this.zoom * factor, this.stageWidth / 2, this.stageHeight / 2);
  }

  zoomAt(targetZoom, pivotSx, pivotSy) {
    if (!this.workingCanvas) return;
    const nextZoom = Math.max(0.5, Math.min(8, targetZoom));
    const before = this._getTransform();
    const ix = (pivotSx - before.originX) / before.scale;
    const iy = (pivotSy - before.originY) / before.scale;

    this.zoom = nextZoom;
    const nextScale = before.fitScale * this.zoom;
    const centeredX = (this.stageWidth - this.workingCanvas.width * nextScale) / 2;
    const centeredY = (this.stageHeight - this.workingCanvas.height * nextScale) / 2;

    this.panX = pivotSx - ix * nextScale - centeredX;
    this.panY = pivotSy - iy * nextScale - centeredY;
    this.render();
  }

  _getTransform() {
    if (!this.workingCanvas) {
      return { fitScale: 1, scale: 1, originX: 0, originY: 0 };
    }
    const pad = 16;
    const availW = Math.max(40, this.stageWidth - pad * 2);
    const availH = Math.max(40, this.stageHeight - pad * 2);
    const fitScale = Math.min(
      availW / this.workingCanvas.width,
      availH / this.workingCanvas.height
    );
    const scale = fitScale * this.zoom;
    const originX = (this.stageWidth - this.workingCanvas.width * scale) / 2 + this.panX;
    const originY = (this.stageHeight - this.workingCanvas.height * scale) / 2 + this.panY;
    return { fitScale, scale, originX, originY };
  }

  _stageToImage(sx, sy) {
    const { scale, originX, originY } = this._getTransform();
    return {
      x: (sx - originX) / scale,
      y: (sy - originY) / scale,
    };
  }

  _imageToStage(ix, iy) {
    const { scale, originX, originY } = this._getTransform();
    return {
      x: originX + ix * scale,
      y: originY + iy * scale,
    };
  }

  _clampImagePoint(pt) {
    return {
      x: Math.max(0, Math.min(this.workingCanvas.width, pt.x)),
      y: Math.max(0, Math.min(this.workingCanvas.height, pt.y)),
    };
  }

  _getStagePoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  _hitTestHandle(sx, sy, pointerType) {
    if (!this.selection) return null;
    const { x, y, w, h } = this.selection;
    const tl = this._imageToStage(x, y);
    const br = this._imageToStage(x + w, y + h);
    const cx = (tl.x + br.x) / 2;
    const cy = (tl.y + br.y) / 2;

    const radius = pointerType === 'touch' ? 20 : 12;
    const handles = [
      { id: 'nw', x: tl.x, y: tl.y },
      { id: 'ne', x: br.x, y: tl.y },
      { id: 'sw', x: tl.x, y: br.y },
      { id: 'se', x: br.x, y: br.y },
      { id: 'n', x: cx, y: tl.y },
      { id: 's', x: cx, y: br.y },
      { id: 'w', x: tl.x, y: cy },
      { id: 'e', x: br.x, y: cy },
    ];

    for (const handle of handles) {
      if (Math.hypot(sx - handle.x, sy - handle.y) <= radius) {
        return handle.id;
      }
    }
    return null;
  }

  _isInsideSelection(sx, sy) {
    if (!this.selection) return false;
    const tl = this._imageToStage(this.selection.x, this.selection.y);
    const br = this._imageToStage(
      this.selection.x + this.selection.w,
      this.selection.y + this.selection.h
    );
    return sx >= tl.x && sx <= br.x && sy >= tl.y && sy <= br.y;
  }

  _onPointerDown(e) {
    if (!this.workingCanvas) return;
    if (e.button === 2) return; // Ignore right click

    const pt = this._getStagePoint(e);
    this.activePointers.set(e.pointerId, pt);

    if (this.activePointers.size === 2) {
      // Switch to 2-finger pinch & pan
      if (this.dragMode === 'create' && this.selection && (this.selection.w < 4 || this.selection.h < 4)) {
        this.selection = null;
      }
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      this.dragMode = 'pinch';
      this.pinchStart = {
        dist: Math.max(10, dist),
        mid,
        zoom: this.zoom,
        panX: this.panX,
        panY: this.panY,
      };
      return;
    }

    if (this.activePointers.size > 2) return;

    this.canvas.setPointerCapture?.(e.pointerId);

    if (e.button === 1 || this.spacePressed) {
      this.dragMode = 'pan';
      this.dragStartStage = pt;
      this.dragStartPan = { x: this.panX, y: this.panY };
      return;
    }

    const handle = this._hitTestHandle(pt.x, pt.y, e.pointerType);
    if (handle) {
      this.dragMode = 'resize';
      this.dragHandle = handle;
      this.dragStartImage = this._stageToImage(pt.x, pt.y);
      this.dragStartSelection = { ...this.selection };
      return;
    }

    if (this._isInsideSelection(pt.x, pt.y)) {
      this.dragMode = 'move';
      this.dragStartImage = this._stageToImage(pt.x, pt.y);
      this.dragStartSelection = { ...this.selection };
      return;
    }

    this.dragMode = 'create';
    this.dragStartStage = pt;
    this.dragStartImage = this._clampImagePoint(this._stageToImage(pt.x, pt.y));
    this.selection = {
      x: this.dragStartImage.x,
      y: this.dragStartImage.y,
      w: 0,
      h: 0,
    };
    this.render();
  }

  _onPointerMove(e) {
    if (!this.workingCanvas || !this.activePointers.has(e.pointerId)) return;
    const pt = this._getStagePoint(e);
    this.activePointers.set(e.pointerId, pt);

    if (this.dragMode === 'pinch' && this.activePointers.size === 2 && this.pinchStart) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const nextZoom = Math.max(0.5, Math.min(8, this.pinchStart.zoom * (dist / this.pinchStart.dist)));

      this.zoom = nextZoom;
      this.panX = this.pinchStart.panX + (mid.x - this.pinchStart.mid.x);
      this.panY = this.pinchStart.panY + (mid.y - this.pinchStart.mid.y);
      this.render();
      return;
    }

    if (this.dragMode === 'pan' && this.dragStartStage && this.dragStartPan) {
      this.panX = this.dragStartPan.x + (pt.x - this.dragStartStage.x);
      this.panY = this.dragStartPan.y + (pt.y - this.dragStartStage.y);
      this.render();
      return;
    }

    if (this.dragMode === 'create' && this.dragStartImage) {
      const curr = this._clampImagePoint(this._stageToImage(pt.x, pt.y));
      const x = Math.min(this.dragStartImage.x, curr.x);
      const y = Math.min(this.dragStartImage.y, curr.y);
      const w = Math.abs(curr.x - this.dragStartImage.x);
      const h = Math.abs(curr.y - this.dragStartImage.y);
      this.selection = { x, y, w, h };
      this.render();
      return;
    }

    if (this.dragMode === 'move' && this.dragStartImage && this.dragStartSelection) {
      const curr = this._stageToImage(pt.x, pt.y);
      const dx = curr.x - this.dragStartImage.x;
      const dy = curr.y - this.dragStartImage.y;
      const maxW = this.workingCanvas.width - this.dragStartSelection.w;
      const maxH = this.workingCanvas.height - this.dragStartSelection.h;
      this.selection = {
        x: Math.max(0, Math.min(maxW, this.dragStartSelection.x + dx)),
        y: Math.max(0, Math.min(maxH, this.dragStartSelection.y + dy)),
        w: this.dragStartSelection.w,
        h: this.dragStartSelection.h,
      };
      this.render();
      return;
    }

    if (this.dragMode === 'resize' && this.dragStartSelection && this.dragHandle) {
      const curr = this._clampImagePoint(this._stageToImage(pt.x, pt.y));
      const s = this.dragStartSelection;
      let left = s.x;
      let top = s.y;
      let right = s.x + s.w;
      let bottom = s.y + s.h;

      if (this.dragHandle.includes('w')) left = Math.min(curr.x, right - 8);
      if (this.dragHandle.includes('e')) right = Math.max(curr.x, left + 8);
      if (this.dragHandle.includes('n')) top = Math.min(curr.y, bottom - 8);
      if (this.dragHandle.includes('s')) bottom = Math.max(curr.y, top + 8);

      this.selection = {
        x: left,
        y: top,
        w: right - left,
        h: bottom - top,
      };
      this.render();
    }
  }

  _onPointerUp(e) {
    if (!this.activePointers.has(e.pointerId)) return;
    this.activePointers.delete(e.pointerId);

    if (this.dragMode === 'create' && this.selection) {
      // Discard accidental tiny tap
      const tl = this._imageToStage(this.selection.x, this.selection.y);
      const br = this._imageToStage(
        this.selection.x + this.selection.w,
        this.selection.y + this.selection.h
      );
      if (Math.abs(br.x - tl.x) < 8 || Math.abs(br.y - tl.y) < 8) {
        this.selection = null;
      }
    }

    if (this.activePointers.size === 0) {
      this.dragMode = null;
      this.dragHandle = null;
      this.dragStartStage = null;
      this.dragStartImage = null;
      this.dragStartSelection = null;
      this.dragStartPan = null;
      this.pinchStart = null;
      this.render();
      this._emitChange();
    }
  }

  _emitChange() {
    this._updatePreview();
    if (typeof this.onChange === 'function') {
      this.onChange({
        hasImage: Boolean(this.workingCanvas),
        selection: this.getNormalizedSelection(),
        imageWidth: this.workingCanvas?.width || 0,
        imageHeight: this.workingCanvas?.height || 0,
      });
    }
  }

  getNormalizedSelection() {
    if (!this.workingCanvas || !this.selection) return null;
    const x = Math.max(0, Math.round(this.selection.x));
    const y = Math.max(0, Math.round(this.selection.y));
    const w = Math.min(this.workingCanvas.width - x, Math.round(this.selection.w));
    const h = Math.min(this.workingCanvas.height - y, Math.round(this.selection.h));
    if (w < 4 || h < 4) return null;
    return { x, y, w, h };
  }

  _updatePreview() {
    if (!this.previewCanvas) return;
    if (!this.workingCanvas) {
      this.previewCanvas.classList.add('hidden');
      return;
    }

    const sel = this.getNormalizedSelection() || {
      x: 0,
      y: 0,
      w: this.workingCanvas.width,
      h: this.workingCanvas.height,
    };

    const maxPreviewW = 120;
    const maxPreviewH = 36;
    const ratio = Math.min(maxPreviewW / sel.w, maxPreviewH / sel.h, 1);
    this.previewCanvas.width = Math.max(1, Math.round(sel.w * ratio));
    this.previewCanvas.height = Math.max(1, Math.round(sel.h * ratio));
    const pctx = this.previewCanvas.getContext('2d');
    pctx.clearRect(0, 0, this.previewCanvas.width, this.previewCanvas.height);
    pctx.drawImage(
      this.workingCanvas,
      sel.x,
      sel.y,
      sel.w,
      sel.h,
      0,
      0,
      this.previewCanvas.width,
      this.previewCanvas.height
    );
    this.previewCanvas.classList.remove('hidden');
  }

  /**
   * Export cropped region (or full image if no selection) as a PNG canvas & base64 data.
   * Caps very large images gently to keep mobile memory safe while preserving sharp text.
   */
  exportTargetCanvas(maxSide = 2600) {
    if (!this.workingCanvas) return null;
    const sel = this.getNormalizedSelection() || {
      x: 0,
      y: 0,
      w: this.workingCanvas.width,
      h: this.workingCanvas.height,
    };

    const scale = Math.min(1, maxSide / Math.max(sel.w, sel.h));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(sel.w * scale));
    out.height = Math.max(1, Math.round(sel.h * scale));
    const octx = out.getContext('2d');
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(
      this.workingCanvas,
      sel.x,
      sel.y,
      sel.w,
      sel.h,
      0,
      0,
      out.width,
      out.height
    );
    return out;
  }

  render() {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.stageWidth, this.stageHeight);

    if (!this.workingCanvas) return;

    const { scale, originX, originY } = this._getTransform();
    const drawW = this.workingCanvas.width * scale;
    const drawH = this.workingCanvas.height * scale;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.workingCanvas, originX, originY, drawW, drawH);

    const sel = this.selection;
    if (!sel || sel.w < 1 || sel.h < 1) return;

    const sx = originX + sel.x * scale;
    const sy = originY + sel.y * scale;
    const sw = sel.w * scale;
    const sh = sel.h * scale;

    // Dim area outside selection using 4 rects around selection
    ctx.fillStyle = 'rgba(15, 23, 42, 0.56)';
    ctx.fillRect(originX, originY, drawW, Math.max(0, sy - originY));
    ctx.fillRect(
      originX,
      sy + sh,
      drawW,
      Math.max(0, originY + drawH - (sy + sh))
    );
    ctx.fillRect(originX, sy, Math.max(0, sx - originX), sh);
    ctx.fillRect(
      sx + sw,
      sy,
      Math.max(0, originX + drawW - (sx + sw)),
      sh
    );

    // Selection border
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.strokeRect(sx, sy, sw, sh);

    // Subtle dashed inner border for high contrast on light backgrounds
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(sx + 1, sy + 1, Math.max(0, sw - 2), Math.max(0, sh - 2));
    ctx.restore();

    // Draw corner & edge handles
    const handlePts = [
      [sx, sy],
      [sx + sw, sy],
      [sx, sy + sh],
      [sx + sw, sy + sh],
      [sx + sw / 2, sy],
      [sx + sw / 2, sy + sh],
      [sx, sy + sh / 2],
      [sx + sw, sy + sh / 2],
    ];

    for (const [hx, hy] of handlePts) {
      ctx.beginPath();
      ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#4f46e5';
      ctx.stroke();
    }
  }
}

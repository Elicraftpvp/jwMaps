/**
 * Visualizador interativo de imagem em tela cheia com suporte a
 * Pinch-to-Zoom (2 dedos), Pan (1 dedo / mouse), Duplo Toque, Roda do Mouse
 * e controles flutuantes (+, -, Resetar).
 */
(function (global) {
    class ImageZoomViewer {
        constructor(container, options = {}) {
            this.container = typeof container === 'string' ? document.querySelector(container) : container;
            if (!this.container) return;

            this.minScale = options.minScale || 1;
            this.maxScale = options.maxScale || 5;
            this.doubleTapScale = options.doubleTapScale || 2.5;
            this.step = options.step || 0.5;

            this.scale = 1;
            this.tx = 0;
            this.ty = 0;

            this.isPanning = false;
            this.isPinching = false;
            this.startX = 0;
            this.startY = 0;
            this.startTx = 0;
            this.startTy = 0;
            this.startDist = 0;
            this.startScale = 1;
            this.lastTapTime = 0;
            this.lastTapX = 0;
            this.lastTapY = 0;

            this._setupContainer();
            this._createControls();
            this._bindEvents();
        }

        _setupContainer() {
            this.container.style.position = 'relative';
            this.container.style.overflow = 'hidden';
            this.container.style.touchAction = 'none';
            this.container.style.userSelect = 'none';
            this.container.style.webkitUserSelect = 'none';
        }

        _getImg() {
            return this.container.querySelector('img');
        }

        _createControls() {
            if (this.container.querySelector('.izv-controls')) {
                this.controlsEl = this.container.querySelector('.izv-controls');
                return;
            }
            const bar = document.createElement('div');
            bar.className = 'izv-controls';
            bar.style.cssText = [
                'position: absolute',
                'bottom: 20px',
                'left: 50%',
                'transform: translateX(-50%)',
                'z-index: 10000',
                'display: flex',
                'align-items: center',
                'gap: 8px',
                'background: rgba(0, 0, 0, 0.7)',
                'padding: 6px 12px',
                'border-radius: 999px',
                'backdrop-filter: blur(4px)',
                'border: 1px solid rgba(255,255,255,0.2)',
                'touch-action: manipulation'
            ].join(';');

            const btnStyle = [
                'background: rgba(255,255,255,0.15)',
                'color: #fff',
                'border: none',
                'border-radius: 999px',
                'min-width: 36px',
                'height: 36px',
                'padding: 0 12px',
                'font-size: 0.95rem',
                'font-weight: 600',
                'cursor: pointer',
                'display: inline-flex',
                'align-items: center',
                'justify-content: center',
                'touch-action: manipulation'
            ].join(';');

            bar.innerHTML = `
                <button type="button" class="izv-btn-out" style="${btnStyle}" aria-label="Diminuir zoom" title="Diminuir zoom">−</button>
                <button type="button" class="izv-btn-reset" style="${btnStyle}" aria-label="Resetar zoom" title="Resetar zoom">Resetar</button>
                <button type="button" class="izv-btn-in" style="${btnStyle}" aria-label="Aumentar zoom" title="Aumentar zoom">+</button>
            `;

            this.container.appendChild(bar);
            this.controlsEl = bar;

            const stop = (e) => e.stopPropagation();
            bar.addEventListener('touchstart', stop, { passive: true });
            bar.addEventListener('mousedown', stop);

            bar.querySelector('.izv-btn-out').addEventListener('click', (e) => {
                e.stopPropagation();
                this.zoomBy(-this.step);
            });
            bar.querySelector('.izv-btn-in').addEventListener('click', (e) => {
                e.stopPropagation();
                this.zoomBy(this.step);
            });
            bar.querySelector('.izv-btn-reset').addEventListener('click', (e) => {
                e.stopPropagation();
                this.reset(true);
            });
        }

        setControlsVisible(visible) {
            if (this.controlsEl) {
                this.controlsEl.style.display = visible ? 'flex' : 'none';
            }
            this.container.style.touchAction = visible ? 'none' : 'auto';
        }

        _applyTransform(animate = false) {
            const img = this._getImg();
            if (!img) return;
            img.style.transition = animate ? 'transform 0.2s ease-out' : 'none';
            img.style.transformOrigin = 'center center';
            img.style.transform = `translate3d(${this.tx}px, ${this.ty}px, 0) scale(${this.scale})`;
            img.style.cursor = this.scale > 1 ? (this.isPanning ? 'grabbing' : 'grab') : 'zoom-in';
        }

        _clampPan() {
            const rect = this.container.getBoundingClientRect();
            const maxX = Math.max(0, (rect.width * (this.scale - 1)) / 2 + 80);
            const maxY = Math.max(0, (rect.height * (this.scale - 1)) / 2 + 80);
            this.tx = Math.max(-maxX, Math.min(maxX, this.tx));
            this.ty = Math.max(-maxY, Math.min(maxY, this.ty));
        }

        zoomBy(delta) {
            this.setScale(this.scale + delta, true);
        }

        setScale(newScale, animate = false) {
            const clamped = Math.max(this.minScale, Math.min(this.maxScale, newScale));
            this.scale = clamped;
            if (this.scale <= 1) {
                this.tx = 0;
                this.ty = 0;
            } else {
                this._clampPan();
            }
            this._applyTransform(animate);
        }

        reset(animate = false) {
            this.scale = 1;
            this.tx = 0;
            this.ty = 0;
            this.isPanning = false;
            this.isPinching = false;
            this._applyTransform(animate);
        }

        _getTouchDist(t1, t2) {
            const dx = t1.clientX - t2.clientX;
            const dy = t1.clientY - t2.clientY;
            return Math.hypot(dx, dy);
        }

        _bindEvents() {
            // Touch Events (Pinch + Pan + Double Tap)
            this.container.addEventListener('touchstart', (e) => {
                const img = this._getImg();
                if (!img) return;

                if (e.touches.length === 2) {
                    this.isPinching = true;
                    this.isPanning = false;
                    this.startDist = this._getTouchDist(e.touches[0], e.touches[1]);
                    this.startScale = this.scale;
                } else if (e.touches.length === 1) {
                    const now = Date.now();
                    const touch = e.touches[0];
                    const dt = now - this.lastTapTime;
                    const dist = Math.hypot(touch.clientX - this.lastTapX, touch.clientY - this.lastTapY);

                    if (dt > 0 && dt < 300 && dist < 30) {
                        e.preventDefault();
                        this.lastTapTime = 0;
                        if (this.scale > 1.05) {
                            this.reset(true);
                        } else {
                            this.setScale(this.doubleTapScale, true);
                        }
                        return;
                    }

                    this.lastTapTime = now;
                    this.lastTapX = touch.clientX;
                    this.lastTapY = touch.clientY;

                    if (this.scale > 1) {
                        this.isPanning = true;
                        this.startX = touch.clientX;
                        this.startY = touch.clientY;
                        this.startTx = this.tx;
                        this.startTy = this.ty;
                    }
                }
            }, { passive: false });

            this.container.addEventListener('touchmove', (e) => {
                const img = this._getImg();
                if (!img) return;

                if (this.isPinching && e.touches.length === 2) {
                    e.preventDefault();
                    const dist = this._getTouchDist(e.touches[0], e.touches[1]);
                    if (this.startDist > 0) {
                        const nextScale = this.startScale * (dist / this.startDist);
                        this.setScale(nextScale, false);
                    }
                } else if (this.isPanning && e.touches.length === 1 && this.scale > 1) {
                    e.preventDefault();
                    const touch = e.touches[0];
                    this.tx = this.startTx + (touch.clientX - this.startX);
                    this.ty = this.startTy + (touch.clientY - this.startY);
                    this._clampPan();
                    this._applyTransform(false);
                }
            }, { passive: false });

            this.container.addEventListener('touchend', (e) => {
                if (e.touches.length < 2) {
                    this.isPinching = false;
                }
                if (e.touches.length === 0) {
                    this.isPanning = false;
                } else if (e.touches.length === 1 && this.scale > 1) {
                    this.isPanning = true;
                    this.startX = e.touches[0].clientX;
                    this.startY = e.touches[0].clientY;
                    this.startTx = this.tx;
                    this.startTy = this.ty;
                }
            });

            // Mouse Wheel Zoom
            this.container.addEventListener('wheel', (e) => {
                const img = this._getImg();
                if (!img) return;
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.35 : -0.35;
                this.setScale(this.scale + delta, false);
            }, { passive: false });

            // Mouse Pan
            this.container.addEventListener('mousedown', (e) => {
                const img = this._getImg();
                if (!img || this.scale <= 1 || e.button !== 0) return;
                e.preventDefault();
                this.isPanning = true;
                this.startX = e.clientX;
                this.startY = e.clientY;
                this.startTx = this.tx;
                this.startTy = this.ty;
                this._applyTransform(false);
            });

            window.addEventListener('mousemove', (e) => {
                if (!this.isPanning) return;
                this.tx = this.startTx + (e.clientX - this.startX);
                this.ty = this.startTy + (e.clientY - this.startY);
                this._clampPan();
                this._applyTransform(false);
            });

            window.addEventListener('mouseup', () => {
                if (!this.isPanning) return;
                this.isPanning = false;
                this._applyTransform(false);
            });

            // Double click (Desktop)
            this.container.addEventListener('dblclick', (e) => {
                const img = this._getImg();
                if (!img) return;
                if (this.scale > 1.05) {
                    this.reset(true);
                } else {
                    this.setScale(this.doubleTapScale, true);
                }
            });
        }
    }

    global.ImageZoomViewer = ImageZoomViewer;
})(window);

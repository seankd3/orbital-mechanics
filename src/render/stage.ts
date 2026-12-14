import { OrthographicCamera, PerspectiveCamera, Scene, WebGLRenderer, type Camera } from 'three';
import { useMeterLogDepth } from './depth';
import { VOID } from './palette';

/**
 * Renderer and the two cameras: a true-scale perspective chase camera and
 * a top-down orthographic map camera. No post-processing: lines are
 * anti-aliased analytically in their own shader (see lines.ts).
 */
export class Stage {
  readonly scene = new Scene();
  readonly canvas = document.createElement('canvas');
  readonly renderer: WebGLRenderer | null;
  readonly chase: PerspectiveCamera;
  readonly map: OrthographicCamera;
  active: Camera;
  /** Map half-height in render units. */
  mapHalfHeight = 20;

  constructor(container: HTMLElement) {
    useMeterLogDepth();
    this.scene.background = VOID;
    const context = this.canvas.getContext('webgl2', { antialias: true, alpha: false });
    this.renderer = context && new WebGLRenderer({ canvas: this.canvas, context, logarithmicDepthBuffer: true });
    container.appendChild(this.canvas);

    // 0.1 m to 10 billion km: logarithmic depth keeps it all ordered.
    this.chase = new PerspectiveCamera(50, 1, 1e-7, 1e7);
    this.map = new OrthographicCamera(-1, 1, 1, -1, 1e-3, 1e7);
    this.active = this.chase;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.canvas.addEventListener('webglcontextrestored', () => this.resize());
  }

  setMapHalfHeight(h: number): void {
    this.mapHalfHeight = h;
    this.updateMap();
  }

  resize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer?.setDrawingBufferSize(w, h, Math.min(window.devicePixelRatio, 2));
    this.chase.aspect = w / h;
    this.chase.updateProjectionMatrix();
    this.updateMap();
  }

  private updateMap(): void {
    const aspect = this.chase.aspect;
    const h = this.mapHalfHeight;
    Object.assign(this.map, { top: h, bottom: -h, left: -h * aspect, right: h * aspect });
    this.map.updateProjectionMatrix();
  }

  render(): void {
    // Moving an iframe between displays can change DPR without a resize event.
    if (this.renderer && this.renderer.getPixelRatio() !== Math.min(window.devicePixelRatio, 2)) this.resize();
    this.renderer?.render(this.scene, this.active);
  }
}

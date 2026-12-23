import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { angleDiff } from '../engine/geometry';
import type { FramePreloader } from '../engine/imageryProvider';

interface SphereViewer360Props {
  photoId: string;
  imageUrl: string;
  fallbackUrl?: string;
  photoHeading: number | null;
  targetBearing: number;
  isFreeLook: boolean;
  isPlaying: boolean;
  preloader: FramePreloader;
  onEnterFreeLook: () => void;
  onTextureReady?: () => void;
  onImageFailed?: (photoId: string) => void;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTexA;
  uniform sampler2D uTexB;
  uniform float uMix;
  uniform float uHasA;
  varying vec2 vUv;

  void main() {
    vec4 colB = texture2D(uTexB, vUv);
    if (uHasA < 0.5) {
      gl_FragColor = colB;
      return;
    }
    vec4 colA = texture2D(uTexA, vUv);
    gl_FragColor = mix(colA, colB, clamp(uMix, 0.0, 1.0));
  }
`;

/**
 * Lightweight Three.js WebGL 360° equirectangular panorama viewer
 * featuring GPU crossfade transitions, automatic road-direction yaw alignment,
 * subtle forward FOV push during playback, and interactive 360° drag/zoom.
 */
export function SphereViewer360({
  photoId,
  imageUrl,
  fallbackUrl,
  photoHeading,
  targetBearing,
  isFreeLook,
  isPlaying,
  preloader,
  onEnterFreeLook,
  onTextureReady,
  onImageFailed,
}: SphereViewer360Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({
    yaw: 0,
    pitch: 2,
    targetYaw: 0,
    targetPitch: 2,
    fov: 76,
    baseFov: 76,
    isFreeLook,
    isPlaying,
    isDragging: false,
    lastX: 0,
    lastY: 0,
    mixStart: 0,
    mixDuration: 240,
    transitionActive: false,
    onEnterFreeLook,
    onTextureReady,
    onImageFailed,
  });

  stateRef.current.isFreeLook = isFreeLook;
  stateRef.current.isPlaying = isPlaying;
  stateRef.current.onEnterFreeLook = onEnterFreeLook;
  stateRef.current.onTextureReady = onTextureReady;
  stateRef.current.onImageFailed = onImageFailed;

  const glRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    material: THREE.ShaderMaterial;
    texA: THREE.Texture | null;
    texB: THREE.Texture | null;
    currentUrl: string;
    rafId: number;
  } | null>(null);

  // Compute desired yaw relative to captured 360 photo heading
  useEffect(() => {
    if (!isFreeLook) {
      const relative =
        photoHeading !== null ? angleDiff(photoHeading, targetBearing) : 0;
      stateRef.current.targetYaw = relative;
      stateRef.current.targetPitch = 1.5;
    }
  }, [photoHeading, targetBearing, isFreeLook]);

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(76, width / height, 0.1, 1100);
    camera.position.set(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    // Inverted sphere so texture renders on interior surface
    const geometry = new THREE.SphereGeometry(500, 64, 40);
    geometry.scale(-1, 1, 1);

    const blankTex = new THREE.DataTexture(new Uint8Array([14, 17, 22, 255]), 1, 1);
    blankTex.needsUpdate = true;

    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: {
        uTexA: { value: blankTex },
        uTexB: { value: blankTex },
        uMix: { value: 1.0 },
        uHasA: { value: 0.0 },
      },
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(geometry, material);
    // Align center of equirectangular image (u = 0.5) toward -Z / +X forward orientation
    mesh.rotation.y = -Math.PI / 2;
    scene.add(mesh);

    const glState = {
      renderer,
      scene,
      camera,
      material,
      texA: null as THREE.Texture | null,
      texB: null as THREE.Texture | null,
      currentUrl: '',
      rafId: 0,
    };
    glRef.current = glState;

    const animate = (now: number) => {
      glState.rafId = requestAnimationFrame(animate);
      const st = stateRef.current;

      // Crossfade animation + gentle forward zoom feel when advancing frames
      if (st.transitionActive) {
        const elapsed = now - st.mixStart;
        const progress = Math.min(1, elapsed / st.mixDuration);
        const eased = 1 - Math.pow(1 - progress, 3);
        material.uniforms.uMix.value = eased;

        if (st.isPlaying && !st.isFreeLook) {
          // Slight zoom breath gives crisp forward-motion sensation
          const pulse = Math.sin(progress * Math.PI) * 2.4;
          camera.fov = st.baseFov - pulse;
          camera.updateProjectionMatrix();
        }
        if (progress >= 1) {
          st.transitionActive = false;
          if (!st.isFreeLook && Math.abs(camera.fov - st.baseFov) > 0.1) {
            camera.fov = st.baseFov;
            camera.updateProjectionMatrix();
          }
        }
      }

      // Smoothly interpolate camera yaw & pitch
      const lerpSpeed = st.isDragging ? 0.45 : 0.14;
      const yawDelta = angleDiff(st.yaw, st.targetYaw);
      st.yaw = (st.yaw + yawDelta * lerpSpeed + 360) % 360;
      st.pitch += (st.targetPitch - st.pitch) * lerpSpeed;

      const phi = THREE.MathUtils.degToRad(90 - st.pitch);
      const theta = THREE.MathUtils.degToRad(st.yaw);

      const lookAt = new THREE.Vector3(
        500 * Math.sin(phi) * Math.sin(theta),
        500 * Math.cos(phi),
        -500 * Math.sin(phi) * Math.cos(theta),
      );
      camera.lookAt(lookAt);

      renderer.render(scene, camera);
    };
    glState.rafId = requestAnimationFrame(animate);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    // Interactive 360° pointer drag & scroll zoom
    const dom = renderer.domElement;
    dom.style.touchAction = 'none';

    const onPointerDown = (e: PointerEvent) => {
      stateRef.current.isDragging = true;
      stateRef.current.lastX = e.clientX;
      stateRef.current.lastY = e.clientY;
      dom.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const st = stateRef.current;
      if (!st.isDragging) return;
      const dx = e.clientX - st.lastX;
      const dy = e.clientY - st.lastY;
      st.lastX = e.clientX;
      st.lastY = e.clientY;

      if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) {
        if (!st.isFreeLook) {
          st.isFreeLook = true;
          st.onEnterFreeLook();
        }
        st.targetYaw = (st.targetYaw - dx * 0.24 + 360) % 360;
        st.targetPitch = Math.max(-55, Math.min(55, st.targetPitch + dy * 0.2));
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      stateRef.current.isDragging = false;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const st = stateRef.current;
      st.baseFov = Math.max(44, Math.min(96, st.baseFov + e.deltaY * 0.04));
      camera.fov = st.baseFov;
      camera.updateProjectionMatrix();
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(glState.rafId);
      resizeObserver.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      glState.texA?.dispose();
      glState.texB?.dispose();
      blankTex.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      if (dom.parentNode === container) {
        container.removeChild(dom);
      }
      glRef.current = null;
    };
  }, []);

  // Load new 360° image texture and crossfade smoothly
  useEffect(() => {
    const gl = glRef.current;
    if (!gl || !imageUrl || gl.currentUrl === imageUrl) return;

    let cancelled = false;
    const applyImage = (img: HTMLImageElement) => {
      if (cancelled || !glRef.current) return;
      const newTex = new THREE.Texture(img);
      newTex.colorSpace = THREE.SRGBColorSpace;
      newTex.minFilter = THREE.LinearFilter;
      newTex.magFilter = THREE.LinearFilter;
      newTex.generateMipmaps = false;
      newTex.needsUpdate = true;

      // Rotate texB -> texA, put newTex in texB
      if (gl.texA && gl.texA !== gl.texB) {
        gl.texA.dispose();
      }
      if (gl.texB) {
        gl.texA = gl.texB;
        gl.material.uniforms.uTexA.value = gl.texA;
        gl.material.uniforms.uHasA.value = 1.0;
        gl.material.uniforms.uMix.value = 0.0;
        stateRef.current.mixStart = performance.now();
        stateRef.current.transitionActive = true;
      } else {
        gl.material.uniforms.uHasA.value = 0.0;
        gl.material.uniforms.uMix.value = 1.0;
      }

      gl.texB = newTex;
      gl.material.uniforms.uTexB.value = newTex;
      gl.currentUrl = imageUrl;
      stateRef.current.onTextureReady?.();
    };

    const loadTextureUrl = (url: string, allowFallback: boolean) => {
      const cached = preloader.getLoaded(url);
      if (cached && cached.complete && cached.naturalWidth > 0) {
        applyImage(cached);
        return;
      }

      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => applyImage(img);
      img.onerror = () => {
        if (cancelled) return;
        if (allowFallback && fallbackUrl && fallbackUrl !== url) {
          loadTextureUrl(fallbackUrl, false);
        } else {
          stateRef.current.onImageFailed?.(photoId);
        }
      };
      img.src = url;
    };

    loadTextureUrl(imageUrl, true);

    return () => {
      cancelled = true;
    };
  }, [photoId, imageUrl, fallbackUrl, preloader]);

  return (
    <div
      ref={containerRef}
      className="sphere-viewer-canvas"
      aria-label="Pemutar Panorama 360 Derajat — geser untuk melihat sekeliling"
    />
  );
}

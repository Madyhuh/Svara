/**
 * Svara Vision & Recognition Shared Client Engine
 * 
 * Reusable camera initialization, MediaPipe landmark tracking, skeleton rendering,
 * and recognition API calls for both Recognition Studio and Practice Studio.
 * 
 * NOTE: Multi-hand landmark tracking enables visual tracking of up to 2 hands on canvas.
 * Isolated static model inference is evaluated on detected handshape features.
 */

(function (global) {
  'use strict';

  // Landmark skeleton connections for 21 MediaPipe hand points
  const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],        // Thumb
    [0, 5], [5, 6], [6, 7], [7, 8],        // Index
    [5, 9], [9, 10], [10, 11], [11, 12],   // Middle
    [9, 13], [13, 14], [14, 15], [15, 16], // Ring
    [13, 17], [17, 18], [18, 19], [19, 20], // Pinky
    [0, 17]                                // Palm base
  ];

  /**
   * Draw hand landmarks and connecting skeleton bones on a 2D canvas context.
   * @param {CanvasRenderingContext2D} ctx - Target 2D canvas context
   * @param {Array} landmarks - 21 landmark points [{x, y, z}] normalized [0, 1]
   * @param {number} width - Canvas rendering width
   * @param {number} height - Canvas rendering height
   * @param {Object} [styles] - Optional rendering styles
   */
  function drawHandSkeleton(ctx, landmarks, width, height, styles = {}) {
    if (!ctx || !landmarks || !landmarks.length) return;

    const boneColor = styles.boneColor || '#B08D57';
    const boneWidth = styles.boneWidth || 2.5;
    const jointColor = styles.jointColor || '#FBCF84';
    const rootJointColor = styles.rootJointColor || '#1E355F';
    const jointRadius = styles.jointRadius || 4;

    // Draw skeleton bone segments
    ctx.strokeStyle = boneColor;
    ctx.lineWidth = boneWidth;
    for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
      const [startIdx, endIdx] = HAND_CONNECTIONS[i];
      const p1 = landmarks[startIdx];
      const p2 = landmarks[endIdx];
      if (!p1 || !p2) continue;
      ctx.beginPath();
      ctx.moveTo(p1.x * width, p1.y * height);
      ctx.lineTo(p2.x * width, p2.y * height);
      ctx.stroke();
    }

    // Draw landmark joint points
    for (let i = 0; i < landmarks.length; i++) {
      const pt = landmarks[i];
      ctx.beginPath();
      ctx.arc(pt.x * width, pt.y * height, jointRadius, 0, 2 * Math.PI);
      ctx.fillStyle = i === 0 ? rootJointColor : jointColor;
      ctx.fill();
      ctx.strokeStyle = '#F7F4EB';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  /**
   * Send detected hand landmarks to Svara backend recognition adapter.
   * @param {string} language - ISO/Short code (e.g. 'ASL', 'ISL', 'BSL')
   * @param {Array} hands - Array of hand landmark arrays
   * @returns {Promise<Object>} API response payload
   */
  async function callRecognitionApi(language, hands) {
    const response = await fetch('/api/recognize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: language || 'ASL',
        hands: Array.isArray(hands) ? hands : []
      })
    });
    if (!response.ok) {
      throw new Error(`Recognition API failed with HTTP ${response.status}`);
    }
    return await response.json();
  }

  /**
   * SvaraVisionTracker encapsulates MediaPipe Hands + CameraUtils lifecycle
   */
  class SvaraVisionTracker {
    /**
     * @param {Object} options
     * @param {HTMLVideoElement} options.video - Target video element
     * @param {HTMLCanvasElement} options.canvas - Target canvas element
     * @param {number} [options.maxNumHands=2] - Maximum hands to track (visual tracking)
     * @param {number} [options.inferenceInterval=200] - Minimum ms between inference callbacks
     * @param {number} [options.emptyInferenceInterval=400] - Minimum ms between empty hand inferences
     * @param {boolean} [options.renderSkeleton=true] - Whether to render full skeleton or simple dots
     * @param {Object} [options.renderStyles] - Style overrides for canvas rendering
     * @param {Function} [options.onFrameResults] - Callback per frame: ({ multiHandLandmarks, width, height })
     * @param {Function} [options.onInferenceReady] - Callback when rate limiter triggers: (multiHandLandmarks)
     * @param {Function} [options.onError] - Error handler
     */
    constructor(options = {}) {
      this.video = options.video;
      this.canvas = options.canvas;
      this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
      this.maxNumHands = options.maxNumHands !== undefined ? options.maxNumHands : 2;
      this.inferenceInterval = options.inferenceInterval || 200;
      this.emptyInferenceInterval = options.emptyInferenceInterval || 400;
      this.renderSkeleton = options.renderSkeleton !== undefined ? options.renderSkeleton : true;
      this.renderStyles = options.renderStyles || {};
      this.onFrameResults = options.onFrameResults || null;
      this.onInferenceReady = options.onInferenceReady || null;
      this.onError = options.onError || null;

      this.cameraInstance = null;
      this.handsInstance = null;
      this.isStreaming = false;
      this.lastInferenceTime = 0;
    }

    async initHands() {
      if (this.handsInstance) return;
      if (typeof Hands === 'undefined') {
        throw new Error('MediaPipe Hands library is not loaded on this page.');
      }

      this.handsInstance = new Hands({
        locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
      });

      this.handsInstance.setOptions({
        maxNumHands: this.maxNumHands,
        modelComplexity: 1,
        minDetectionConfidence: 0.6,
        minTrackingConfidence: 0.6
      });

      this.handsInstance.onResults((results) => this._handleResults(results));
    }

    _handleResults(results) {
      if (!this.isStreaming) return;
      if (this.canvas && this.video) {
        this.canvas.width = this.video.videoWidth || 640;
        this.canvas.height = this.video.videoHeight || 480;

        if (this.ctx) {
          this.ctx.save();
          this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

          const hasHands = results.multiHandLandmarks && results.multiHandLandmarks.length > 0;
          if (hasHands) {
            for (let i = 0; i < results.multiHandLandmarks.length; i++) {
              const hand = results.multiHandLandmarks[i];
              if (this.renderSkeleton) {
                drawHandSkeleton(this.ctx, hand, this.canvas.width, this.canvas.height, this.renderStyles);
              } else {
                // Simplified joint rendering (e.g. for lightweight practice viewport)
                for (let j = 0; j < hand.length; j++) {
                  const pt = hand[j];
                  this.ctx.beginPath();
                  this.ctx.arc(pt.x * this.canvas.width, pt.y * this.canvas.height, 4, 0, 2 * Math.PI);
                  this.ctx.fillStyle = this.renderStyles.jointColor || '#FBCF84';
                  this.ctx.fill();
                }
              }
            }
          }
          this.ctx.restore();
        }
      }

      if (typeof this.onFrameResults === 'function') {
        this.onFrameResults(results);
      }

      // Handle inference throttling
      const now = Date.now();
      const hasHands = results.multiHandLandmarks && results.multiHandLandmarks.length > 0;
      const interval = hasHands ? this.inferenceInterval : this.emptyInferenceInterval;

      if (now - this.lastInferenceTime >= interval) {
        this.lastInferenceTime = now;
        if (typeof this.onInferenceReady === 'function') {
          this.onInferenceReady(results.multiHandLandmarks || []);
        }
      }
    }

    async start() {
      if (!this.video) throw new Error('Target video element not found.');
      if (this.isStreaming) return;

      await this.initHands();

      if (typeof Camera === 'undefined') {
        throw new Error('MediaPipe Camera utils library is not loaded on this page.');
      }

      this.cameraInstance = new Camera(this.video, {
        onFrame: async () => {
          if (this.isStreaming && this.handsInstance) {
            await this.handsInstance.send({ image: this.video });
          }
        },
        width: 640,
        height: 480
      });

      await this.cameraInstance.start();
      this.isStreaming = true;
    }

    async stop() {
      if (this.cameraInstance) {
        await this.cameraInstance.stop();
      }
      this.isStreaming = false;
      if (this.ctx && this.canvas) {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
    }
  }

  // Export to global Svara namespace
  global.SvaraVision = {
    HAND_CONNECTIONS,
    drawHandSkeleton,
    callRecognitionApi,
    SvaraVisionTracker
  };

})(typeof window !== 'undefined' ? window : this);

// Svara Interactive Practice Studio Integration
// Powered by shared SvaraVision tracker & Svara Recognition Adapter

(function () {
  'use strict';

  let currentTarget = 'A';
  const signBtns = document.querySelectorAll('.target-sign-btn');
  const targetTitle = document.getElementById('target-title');
  const targetDesc = document.getElementById('target-desc');

  signBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      signBtns.forEach(b => {
        b.classList.remove('btn-primary');
        b.classList.add('btn-secondary');
      });
      btn.classList.remove('btn-secondary');
      btn.classList.add('btn-primary');
      currentTarget = btn.getAttribute('data-sign');
      const descText = btn.getAttribute('data-desc') || '';
      if (targetTitle) targetTitle.textContent = `Target: ASL Letter ${currentTarget}`;
      if (targetDesc) targetDesc.textContent = descText;
    });
  });

  const video = document.getElementById('webcam');
  const canvas = document.getElementById('landmark-canvas');
  const btnToggle = document.getElementById('btn-practice-cam-toggle');
  const promptEl = document.getElementById('practice-prompt');
  const badge = document.getElementById('practice-badge');
  const predEl = document.getElementById('practice-live-prediction');
  const confEl = document.getElementById('practice-live-confidence');
  let currentRequestId = 0; // Guard against stale async responses

  function updatePracticeUI(data) {
    if (!badge || !predEl || !confEl) return;

    if (data.status === 'recognized') {
      predEl.textContent = data.prediction;
      confEl.textContent = (data.confidence * 100).toFixed(1) + '%';
      if (data.prediction === currentTarget) {
        badge.textContent = '✓ Correct Match!';
        badge.className = 'studio-badge practice-badge-success';
      } else {
        badge.textContent = `Detected ${data.prediction} (Target: ${currentTarget})`;
        badge.className = 'studio-badge practice-badge-warn';
      }
    } else {
      predEl.textContent = '—';
      confEl.textContent = data.confidence ? (data.confidence * 100).toFixed(1) + '%' : '0.0%';
      badge.textContent = 'Adjust Handshape';
      badge.className = 'studio-badge practice-badge-neutral';
    }
  }

  const tracker = new SvaraVision.SvaraVisionTracker({
    video: video,
    canvas: canvas,
    maxNumHands: 1,
    inferenceInterval: 250,
    emptyInferenceInterval: 500,
    renderSkeleton: false, // Practice uses clean landmark dots as designed
    renderStyles: {
      jointColor: '#FBCF84'
    },
    onFrameResults: (results) => {
      const hasHands = results.multiHandLandmarks && results.multiHandLandmarks.length > 0;
      if (!hasHands && tracker.isStreaming) {
        if (badge) {
          badge.textContent = 'No Hand Detected';
          badge.className = 'studio-badge practice-badge-neutral';
        }
        if (predEl) predEl.textContent = '—';
        if (confEl) confEl.textContent = '0.0%';
      }
    },
    onInferenceReady: async (hands) => {
      if (!hands || hands.length === 0 || !tracker.isStreaming) return;
      const thisRequestId = ++currentRequestId;
      try {
        const data = await SvaraVision.callRecognitionApi('ASL', hands);
        if (!tracker.isStreaming || thisRequestId !== currentRequestId) return;
        updatePracticeUI(data);
      } catch (e) {
        if (thisRequestId === currentRequestId && tracker.isStreaming) {
          console.error('[Svara Practice] Recognition error:', e);
        }
      }
    }
  });

  btnToggle?.addEventListener('click', async () => {
    if (!tracker.isStreaming) {
      try {
        await tracker.start();
        if (promptEl) promptEl.style.display = 'none';
        if (btnToggle) btnToggle.textContent = 'Stop Camera';
      } catch (err) {
        console.error('[Svara Practice] Camera start failed:', err);
      }
    } else {
      currentRequestId++; // Invalidate pending responses
      await tracker.stop();
      if (promptEl) promptEl.style.display = 'block';
      if (btnToggle) btnToggle.textContent = 'Start Camera';
      if (badge) {
        badge.textContent = 'Camera Inactive';
        badge.className = 'studio-badge practice-badge-neutral';
      }
      if (predEl) predEl.textContent = '—';
      if (confEl) confEl.textContent = '0.0%';
    }
  });

  window.addEventListener('pagehide', async () => {
    if (tracker.isStreaming) {
      await tracker.stop();
    }
  });
})();

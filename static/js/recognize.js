// Svara Recognition Studio Integration
// Powered by shared SvaraVision tracker & Svara Recognition Adapter

(function () {
  "use strict";

  const video = document.getElementById("webcam");
  const canvas = document.getElementById("landmark-canvas");
  const btnStart = document.getElementById("btn-start-camera");
  const btnStop = document.getElementById("btn-stop-camera");
  const promptEl = document.getElementById("camera-prompt");
  const streamState = document.getElementById("studio-stream-state");
  const langSelect = document.getElementById("language-select");

  const badgeStatus = document.getElementById("badge-status");
  const displayPred = document.getElementById("display-prediction");
  const statusDesc = document.getElementById("lbl-status-desc");
  const confNum = document.getElementById("lbl-confidence-num");
  const confBar = document.getElementById("bar-confidence");
  const tapeOutput = document.getElementById("tape-output");
  const btnClearTape = document.getElementById("btn-clear-tape");
  const btnSpeakTape = document.getElementById("btn-speak-tape");

  let accumulatedTranscript = "";
  let lastStableLetter = null;
  let candidateSign = null;
  let candidateStreakCount = 0;
  const STABILITY_THRESHOLD = 3; // Must be seen stably for 3 consecutive inferences
  let currentRequestId = 0;
  let recognitionRequestPending = false; // Guard against stale async responses

  function updateRecognitionUI(result) {
    if (!badgeStatus) return;

    badgeStatus.className = "status-state-pill";

    if (result.status === "no_hand") {
      badgeStatus.classList.add("pill-no-hand");
      badgeStatus.textContent = "No Hand Detected";
      displayPred.textContent = "—";
      statusDesc.textContent = "Hold your hand inside the camera frame.";
      confNum.textContent = "0.0%";
      confBar.style.width = "0%";

      // User withdrew or lowered hand: reset gesture candidate
      candidateSign = null;
      candidateStreakCount = 0;
      lastStableLetter = null; // Unlocks intentionally signing the same letter again!
    } else if (result.status === "model_unavailable") {
      badgeStatus.classList.add("pill-unavailable");
      badgeStatus.textContent = "Recognition Unavailable";
      displayPred.textContent = "—";
      statusDesc.textContent =
        "Recognition currently unavailable for this language.";
      confNum.textContent = "0.0%";
      confBar.style.width = "0%";

      candidateSign = null;
      candidateStreakCount = 0;
    } else if (result.status === "unrecognized") {
      badgeStatus.classList.add("pill-unrecognized");
      badgeStatus.textContent = "Sign Not Recognized";
      displayPred.textContent = result.candidate || '—';
      statusDesc.textContent = result.candidate
        ? `Possible letter: ${result.candidate} (not confirmed)`
        : 'Sign not recognized.';
      const confVal = result.confidence
        ? (result.confidence * 100).toFixed(1)
        : "0.0";
      confNum.textContent = confVal + "%";
      confBar.style.width = confVal + "%";

      // Hand is in transition or neutral between signs: reset candidate
      candidateSign = null;
      candidateStreakCount = 0;
      lastStableLetter = null; // Allows re-signing the same letter after returning to neutral
    } else if (result.status === "recognized") {
      badgeStatus.classList.add("pill-recognized");
      badgeStatus.textContent = `Recognized: ${result.prediction}`;
      displayPred.textContent = result.prediction;
      statusDesc.textContent = `Recognized: ${result.prediction}`;
      const confVal = (result.confidence * 100).toFixed(1);
      confNum.textContent = confVal + "%";
      confBar.style.width = confVal + "%";

      // Transcript tape debouncing & intentional re-entry handling
      if (result.prediction === candidateSign) {
        candidateStreakCount++;
      } else {
        candidateSign = result.prediction;
        candidateStreakCount = 1;
      }

      // When the candidate reaches stability threshold:
      // Append ONLY IF it is not currently held as the active stable letter
      if (candidateStreakCount >= STABILITY_THRESHOLD) {
        if (candidateSign !== lastStableLetter) {
          accumulatedTranscript += candidateSign;
          if (tapeOutput) tapeOutput.textContent = accumulatedTranscript;
          lastStableLetter = candidateSign;
        }
      }
    }
  }

  // Instantiate shared SvaraVision tracker
  const tracker = new SvaraVision.SvaraVisionTracker({
    video: video,
    canvas: canvas,
    maxNumHands: 2,
    inferenceInterval: 200,
    emptyInferenceInterval: 400,
    renderSkeleton: true,
    renderStyles: {
      boneColor: "#B08D57",
      boneWidth: 2.5,
      jointColor: "#FBCF84",
      rootJointColor: "#1E355F",
      jointRadius: 4,
    },

    onInferenceReady: async (hands) => {
      if (!tracker.isStreaming || recognitionRequestPending) return;

      const selectedLang = langSelect ? langSelect.value : "ASL";
      const thisRequestId = ++currentRequestId;

      recognitionRequestPending = true;

      try {
        const result = await SvaraVision.callRecognitionApi(
          selectedLang,
          hands,
        );

        if (!tracker.isStreaming) return;
        if (thisRequestId !== currentRequestId) return;
        if (langSelect && langSelect.value !== selectedLang) return;

        updateRecognitionUI(result);
      } catch (err) {
        console.error("[Svara Studio] Recognition error:", err);
      } finally {
        recognitionRequestPending = false;
      }
    },
  });

  async function startCamera() {
    if (!video) return;
    try {
      await tracker.start();
      if (promptEl) promptEl.style.display = "none";
      if (streamState) {
        streamState.textContent = "● Streaming Live";
        streamState.style.color = "#FBCF84";
      }
    } catch (err) {
      console.error("Camera startup failed:", err);
      if (statusDesc)
        statusDesc.textContent =
          "Camera initialization failed. Check permissions.";
    }
  }

  async function stopCamera() {
    currentRequestId++; // Invalidate any pending in-flight recognition promises
    await tracker.stop();
    if (promptEl) promptEl.style.display = "block";
    if (streamState) {
      streamState.textContent = "● Standby";
      streamState.style.color = "#8A98A8";
    }
    updateRecognitionUI({ status: "no_hand" });
  }

  // Handle language switch immediately to avoid stale updates
  langSelect?.addEventListener("change", () => {
    currentRequestId++; // Invalidate in-flight promises from previous language
    candidateSign = null;
    candidateStreakCount = 0;
    lastStableLetter = null;
    const selectedLang = langSelect.value;
    if (selectedLang !== "ASL") {
      updateRecognitionUI({
        status: "model_unavailable",
        language: selectedLang,
      });
    } else {
      updateRecognitionUI({ status: "no_hand" });
    }
  });

  // Event Listeners
  btnStart?.addEventListener("click", startCamera);
  btnStop?.addEventListener("click", stopCamera);

  btnClearTape?.addEventListener("click", () => {
    accumulatedTranscript = "";
    lastStableLetter = null;
    candidateSign = null;
    candidateStreakCount = 0;
    if (tapeOutput) tapeOutput.textContent = "";
  });

  btnSpeakTape?.addEventListener("click", () => {
    if (accumulatedTranscript && typeof window.speakSvaraText === "function") {
      window.speakSvaraText(accumulatedTranscript);
    }
  });

  window.addEventListener("pagehide", stopCamera);
})();

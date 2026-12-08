// Submission form: the unsaved-changes note and autosave (dspace-angular's
// submission.autosave, see autosave.mjs). Progressive enhancement: without
// it every button of the form saves.
//
// The form carries the settings (edit.mjs):
//   data-autosave-url    where the form is posted in the background (JSON answer)
//   data-autosave-timer  interval of the timed save in ms, 0: off (SubmissionService.startAutoSave)
//   data-autosave-error  Angular's save_error_notice, for answers without a message
// A field with data-autosave saves the form when it changes
// (SectionFormComponent.onChange → dispatchSave): "value" when the new value
// is not empty, "always" whatever it is (hasRelatedCustomError).
//
// The background post is the form as the buttons post it, without files and
// without a button: the server builds the JSON Patch and sends it as a save
// does (no patch logic here). One save at a time (Angular waits for the
// pending one too); a change meanwhile saves again afterwards. A button
// pressed while a save runs waits for it; once a button posted the form
// (save, deposit, discard…), nothing more is sent and late answers are ignored.
(() => {
  function hasValue(el) {
    if (el.type === 'checkbox' || el.type === 'radio') {
      return el.checked;
    }
    return String(el.value ?? '').trim() !== '';
  }

  function setup(form) {
    const state = form.querySelector('[data-state]');
    if (!state) {
      return; // not the submission form (the file editor)
    }
    const stateText = state.querySelector('[data-state-text]');
    const notice = form.querySelector('[data-autosave-notice]');
    const url = form.dataset.autosaveUrl;
    const interval = Number(form.dataset.autosaveTimer) || 0;
    let edits = 0; // changes made on the page
    let saved = 0; // the changes saved so far
    let running = null; // the background save in progress
    let again = false; // something changed while it ran
    let submitting = false; // a button posted the form
    let timer = null;

    const dirty = () => edits !== saved;
    function showState() {
      state.classList.toggle('pending', dirty());
      if (stateText) {
        stateText.textContent = dirty() ? `● ${state.dataset.pending}` : `✓ ${state.dataset.saved}`;
      }
    }
    function notify(texts, level) {
      if (!notice) {
        return;
      }
      notice.replaceChildren(...texts.map((text) => {
        const p = document.createElement('p');
        p.className = `flash flash-${level}`;
        p.textContent = text;
        return p;
      }));
    }
    function failed(texts, level, ...details) {
      console.error('Submission autosave failed:', ...details);
      notify(texts, level);
    }

    async function post() {
      const sent = edits;
      const body = new FormData();
      for (const [name, value] of new FormData(form)) {
        if (typeof value === 'string') {
          body.append(name, value); // files are uploaded by the upload button only
        }
      }
      const response = await fetch(url, {
        method: 'POST', body, credentials: 'same-origin', headers: { Accept: 'application/json' },
      });
      const json = (response.headers.get('Content-Type') ?? '').includes('application/json');
      return { sent, response, answer: json ? await response.json() : null };
    }

    function answered({ sent, response, answer }) {
      if (submitting) {
        return; // the page of the button follows
      }
      if (!response.ok || !answer) {
        failed([answer?.error ?? form.dataset.autosaveError, answer?.detail].filter(Boolean),
          answer?.level ?? 'error', response.status, answer);
        return;
      }
      saved = sent;
      notify(answer.warnings ?? [], 'warning');
      showState();
    }

    function save() {
      if (submitting || !url) {
        return null;
      }
      if (running) {
        again = true;
        return running;
      }
      running = post().then(answered, (error) => {
        // the request did not complete (network, an answer that is not JSON)
        if (!submitting) {
          failed([form.dataset.autosaveError], 'error', error);
        }
      }).finally(() => {
        running = null;
        if (again) {
          again = false;
          if (dirty()) {
            save();
          }
        }
      });
      return running;
    }

    function startTimer() {
      if (interval > 0 && url && timer === null) {
        // a tick without changes sends nothing (Angular sends no PATCH for an empty queue)
        timer = setInterval(() => {
          if (dirty()) {
            save();
          }
        }, interval);
      }
    }
    function stopTimer() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    }

    function changed() {
      edits += 1;
      showState();
    }
    form.addEventListener('input', changed);
    form.addEventListener('change', (event) => {
      changed();
      const field = event.target.closest?.('[data-autosave]');
      if (field && (field.dataset.autosave === 'always' || hasValue(event.target))) {
        save();
      }
    });
    form.addEventListener('submit', (event) => {
      if (event.defaultPrevented) {
        return;
      }
      submitting = true;
      stopTimer();
      if (running) {
        // wait for the background save, then post as the button asked
        event.preventDefault();
        const { submitter } = event;
        running.finally(() => (submitter ? form.requestSubmit(submitter) : form.requestSubmit()));
      }
    });
    window.addEventListener('beforeunload', (event) => {
      if (dirty() && !submitting) {
        event.preventDefault();
      }
    });
    // back to the page from the browser's cache after a post: start again
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) {
        submitting = false;
        startTimer();
      }
    });
    startTimer();
  }

  document.querySelectorAll('form[data-submission]').forEach(setup);
})();

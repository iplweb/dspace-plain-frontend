// Edit bitstream: show the audio/video fields and "Describe new format" only when they apply.
(() => {
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    const form = root.querySelector('form.edit-bitstream');
    if (!form) return;
    const media = form.querySelector('[data-media-type]');
    const format = form.querySelector('[name="selectedFormat"]');
    const update = () => {
      const m = media.value;
      form.querySelector('[data-media="audio"]').hidden = !(m === 'audio' || m === 'audio+video');
      form.querySelector('[data-media="video"]').hidden = !(m === 'video' || m === 'audio+video');
      const box = form.querySelector('[data-new-format]');
      box.hidden = !format.selectedOptions[0] || !format.selectedOptions[0].hasAttribute('data-unknown');
    };
    media.addEventListener('change', update);
    format.addEventListener('change', update);
    update();
  });
})();

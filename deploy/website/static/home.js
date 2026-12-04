(() => {
  const gallery = document.querySelector('.gallery');
  if (!gallery) return;

  const track = gallery.querySelector('.scene-track');
  const slides = Array.from(track.querySelectorAll('.slide'));
  const tabs = Array.from(gallery.querySelectorAll('[data-select]'));
  const steps = Array.from(gallery.querySelectorAll('[data-step]'));
  const count = gallery.querySelector('[data-count]');
  const status = gallery.querySelector('[data-scene-status]');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let current = 0;
  let destination = null;
  let settleTimer = 0;
  let paint = 0;
  let previousWidth = track.clientWidth;
  let resizedIndex = null;
  let resizeTimer = 0;

  function releaseResize() {
    window.clearTimeout(resizeTimer);
    resizedIndex = null;
  }

  function alignResizedSlide() {
    const left = resizedIndex * track.clientWidth;
    if (Math.abs(track.scrollLeft - left) > 1) track.scrollTo({ left, behavior: 'instant' });
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(releaseResize, 240);
  }

  function paintSelection(index) {
    current = index;
    tabs.forEach((tab, i) => {
      if (i === index) tab.setAttribute('aria-current', 'true');
      else tab.removeAttribute('aria-current');
    });
    slides.forEach((slide, i) => {
      slide.toggleAttribute('inert', i !== index);
    });
    steps[0].setAttribute('aria-disabled', String(index === 0));
    steps[1].setAttribute('aria-disabled', String(index === slides.length - 1));
    count.textContent = String(index + 1).padStart(2, '0');
    status.textContent = (index + 1) + ' / ' + slides.length + ' · ' + slides[index].dataset.name;
  }

  function moveTo(index, instant = false) {
    const next = Math.min(slides.length - 1, Math.max(0, index));
    releaseResize();
    window.clearTimeout(settleTimer);
    destination = next;
    paintSelection(next);
    track.scrollTo({
      left: next * track.clientWidth,
      behavior: instant || reducedMotion.matches ? 'instant' : 'smooth'
    });
    if (Math.abs(track.scrollLeft - next * track.clientWidth) <= 1) destination = null;
  }

  function syncPosition() {
    if (track.clientWidth !== previousWidth || resizedIndex !== null) return;
    const nearest = Math.max(0, Math.min(slides.length - 1, Math.round(track.scrollLeft / track.clientWidth)));
    if (nearest !== current) paintSelection(nearest);
  }

  function finishScrolling() {
    window.clearTimeout(settleTimer);
    if (resizedIndex !== null) { alignResizedSlide(); return; }
    destination = null;
    syncPosition();
  }

  function openHash(instant) {
    const index = slides.findIndex(slide => '#' + slide.id === location.hash);
    if (index >= 0) moveTo(index, instant);
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      moveTo(i);
    });
  });
  steps.forEach(button => button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') !== 'true') moveTo(current + Number(button.dataset.step));
  }));
  gallery.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const keys = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: slides.length - 1 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const onTab = tabs.includes(document.activeElement);
    const inSlide = track.contains(document.activeElement) && document.activeElement !== track;
    moveTo(keys[event.key]);
    if (onTab) tabs[current].focus({ preventScroll: true });
    if (inSlide) track.focus({ preventScroll: true });
  });
  function startGesture() {
    releaseResize();
    destination = null;
  }
  track.addEventListener('pointerdown', startGesture, { passive: true });
  track.addEventListener('wheel', startGesture, { passive: true });
  track.addEventListener('scroll', () => {
    if (resizedIndex !== null) {
      alignResizedSlide();
      return;
    }
    if (destination === null && !paint) {
      paint = requestAnimationFrame(() => {
        paint = 0;
        if (destination === null) syncPosition();
      });
    }
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(finishScrolling, 170);
  }, { passive: true });
  track.addEventListener('scrollend', finishScrolling);
  new ResizeObserver(() => {
    if (track.clientWidth !== previousWidth) {
      previousWidth = track.clientWidth;
      // A fling begun at the old width may resume after an orientation change.
      resizedIndex = current;
      destination = null;
      alignResizedSlide();
    }
  }).observe(track);
  gallery.querySelector('.scene-controls').hidden = false;
  paintSelection(0);
  openHash(true);
  window.addEventListener('hashchange', () => openHash(true));
})();

(() => {
  const viewer = document.getElementById('image-viewer');
  if (!viewer || typeof viewer.showModal !== 'function') return;

  const image = document.getElementById('viewer-image');
  const title = document.getElementById('viewer-title');
  const zoom = document.getElementById('viewer-zoom');
  const close = document.getElementById('viewer-close');
  const scroller = viewer.querySelector('.viewer-scroll');
  let opener;

  function setZoom(enabled) {
    viewer.classList.toggle('is-zoomed', enabled);
    zoom.setAttribute('aria-pressed', String(enabled));
    zoom.textContent = enabled ? viewer.dataset.fit : viewer.dataset.zoom;
    scroller.scrollTo(0, 0);
  }

  for (const link of document.querySelectorAll('a[data-view]')) {
    link.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      opener = link;
      title.textContent = link.dataset.title;
      image.alt = link.dataset.alt;
      image.src = link.href;
      setZoom(false);
      viewer.showModal();
    });
  }

  zoom.addEventListener('click', () => setZoom(!viewer.classList.contains('is-zoomed')));
  close.addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => {
    if (event.target === viewer) viewer.close();
  });
  viewer.addEventListener('close', () => {
    if (opener) opener.focus({ preventScroll: true });
  });
})();

(() => {
  const bridge = window.CET6Android;
  if (!bridge) return;
  function makeMenu(title, triggerLabel) {
    const dialog = document.createElement('dialog');
    dialog.className = 'nativeMenu';
    dialog.setAttribute('aria-label', title);
    const bar = document.createElement('div');
    bar.className = 'nativeMenuTitle';
    const heading = document.createElement('h2');
    heading.textContent = title;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '关闭';
    close.onclick = () => dialog.close();
    bar.append(heading, close);
    const content = document.createElement('div');
    content.className = 'nativeMenuItems';
    dialog.append(bar, content);
    document.body.append(dialog);
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = triggerLabel;
    trigger.setAttribute('aria-haspopup', 'dialog');
    content.addEventListener('click', event => {
      if (event.target.closest('a,button')) dialog.close();
    }, true);
    return {trigger, dialog, content};
  }

  function compactNavigation() {
    const moduleNav = document.querySelector('main > .moduleNav');
    const header = document.querySelector('body > header');
    const sidebarLinks = document.getElementById('roomSidebarLinks');
    if (!moduleNav || !header || !sidebarLinks) return;

    const modules = makeMenu('学习模块', '模块');
    modules.trigger.onclick = () => {
      const links = [...sidebarLinks.querySelectorAll('a')].map(link => link.cloneNode(true));
      modules.content.replaceChildren(...links);
      modules.dialog.showModal();
    };

    const more = makeMenu('更多功能', '更多');
    more.trigger.onclick = () => more.dialog.showModal();
    const tools = document.querySelectorAll('#vocabNav a');
    for (const control of header.querySelectorAll('#import,#backup,[data-open-settings]')) more.content.append(control);
    for (const link of tools) more.content.append(link);
    header.append(modules.trigger, more.trigger);
    document.body.classList.add('nativeCompactNavigation');
  }

  function swipeToContinue() {
    const training = document.getElementById('training');
    const next = document.getElementById('nextCard');
    if (!training || !next) return;

    next.textContent = '继续 · 也可右划';
    let swipe;
    const ready = () => !training.hidden && !next.hidden && !next.disabled && !document.querySelector('dialog[open]');
    const reset = () => { swipe = undefined; };
    const isHorizontal = (dx, dy) => dx > Math.abs(dy) * 1.35;

    training.addEventListener('touchstart', event => {
      reset();
      if (event.touches.length !== 1 || !ready() ||
          event.target.closest('input,select,textarea,[contenteditable]')) return;
      const touch = event.changedTouches[0];
      swipe = {id:touch.identifier, x:touch.clientX, y:touch.clientY, horizontal:false};
    }, {passive:true});

    // Keep receiving events when the finger moves off the card. Once the gesture is
    // horizontal, cancel its default action so lifting on a button can't tap it.
    document.addEventListener('touchmove', event => {
      if (!swipe) return;
      if (!ready() || event.touches.length !== 1) { reset(); return; }
      const touch = [...event.changedTouches].find(item => item.identifier === swipe.id);
      if (!touch) return;
      const dx = touch.clientX - swipe.x;
      const dy = touch.clientY - swipe.y;
      if (!swipe.horizontal) {
        if (Math.abs(dy) >= 12 && !isHorizontal(dx, dy)) { reset(); return; }
        if (dx < 12 || !isHorizontal(dx, dy)) return;
        swipe.horizontal = true;
      }
      if (event.cancelable) event.preventDefault();
    }, {capture:true, passive:false});
    document.addEventListener('touchcancel', reset, {capture:true, passive:true});
    document.addEventListener('touchend', event => {
      if (!swipe) return;
      const gesture = swipe;
      reset();
      const touch = [...event.changedTouches].find(item => item.identifier === gesture.id);
      if (!touch || !gesture.horizontal || !ready() || window.getSelection()?.toString()) return;
      const dx = touch.clientX - gesture.x;
      const dy = touch.clientY - gesture.y;
      if (dx < 48 || !isHorizontal(dx, dy)) return;
      if (event.cancelable) event.preventDefault();
      next.click();
      if (!training.hidden) {
        window.scrollTo(0, 0);
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          training.querySelector('.questionPane')?.animate([
            {transform:'translateX(-18px)', opacity:0.75},
            {transform:'translateX(0)', opacity:1}
          ], {duration:155, easing:'ease-out'});
        }
      }
    }, {capture:true, passive:false});
  }

  document.addEventListener('DOMContentLoaded', () => {
    compactNavigation();
    swipeToContinue();
    const settings = document.getElementById('siteSettings');
    if (!settings || typeof bridge.checkForUpdates !== 'function') return;
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = '安卓版本';
    const check = document.createElement('button');
    check.type = 'button';
    check.textContent = '检查更新';
    check.onclick = () => bridge.checkForUpdates();
    section.append(heading, check);
    settings.append(section);
  }, {once:true});

  const createObjectUrl = URL.createObjectURL.bind(URL);
  const revokeObjectUrl = URL.revokeObjectURL.bind(URL);
  const jsonUrls = new Map();
  URL.createObjectURL = blob => {
    const url = createObjectUrl(blob);
    if (blob?.type === 'application/json') jsonUrls.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = url => {
    jsonUrls.delete(url);
    revokeObjectUrl(url);
  };

  const anchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const blob = jsonUrls.get(this.href);
    if (!blob || !this.download) return anchorClick.call(this);
    const name = this.download;
    blob.text().then(json => bridge.saveJson(name, json)).catch(() => {
      window.alert('答卷读取失败，请重新导出。');
    });
  };

  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    configurable: true,
    value: class {
      constructor(text) {
        this.text = String(text);
        this.rate = 1;
      }
    }
  });
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      cancel: () => bridge.stopSpeech(),
      speak: utterance => bridge.speak(utterance.text, utterance.rate)
    }
  });
})();

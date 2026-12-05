(() => {
  'use strict';

  function mountSelect(trigger, onSelect) {
    const list = document.getElementById(trigger.getAttribute('aria-controls'));
    const options = [...list.querySelectorAll('[role="option"]')];
    const valueLabel = trigger.querySelector('.select-value');
    const accessibleValue = trigger.querySelector('.select-accessible-value');
    const chevron = document.getElementById('chevron');
    const mark = document.getElementById('selection-mark');
    let selected = 0;
    let active = 0;
    let search = '';
    let lastKey = 0;

    trigger.append(chevron.content.cloneNode(true));
    for (const option of options) {
      const label = document.createElement('span');
      label.textContent = option.textContent;
      if (option.dataset.copy) {
        label.dataset.copy = option.dataset.copy;
        delete option.dataset.copy;
      }
      option.replaceChildren(label, mark.content.cloneNode(true));
    }

    function highlight(index) {
      options[active].removeAttribute('data-active');
      active = index;
      const option = options[active];
      option.setAttribute('data-active', '');
      trigger.setAttribute('aria-activedescendant', option.id);
      const top = option.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (top < 0) list.scrollTop += top;
      if (top + option.offsetHeight > list.clientHeight) {
        list.scrollTop += top + option.offsetHeight - list.clientHeight;
      }
    }

    function open() {
      list.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      highlight(selected);
    }

    function close() {
      list.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-activedescendant');
      search = '';
      lastKey = 0;
    }

    function choose(index) {
      close();
      if (index !== selected) onSelect(options[index].dataset.value);
    }

    function typeahead(key) {
      const now = Date.now();
      const letter = key.toLocaleLowerCase();
      search = now - lastKey < 650 ? search + letter : letter;
      lastKey = now;
      const repeated = [...search].every(character => character === letter);
      const prefix = repeated ? letter : search;
      const start = repeated ? active + 1 : active;
      for (let step = 0; step < options.length; step++) {
        const index = (start + step) % options.length;
        if (options[index].firstElementChild.textContent.toLocaleLowerCase().startsWith(prefix)) {
          highlight(index);
          break;
        }
      }
    }

    trigger.addEventListener('click', () => list.hidden ? open() : close());
    trigger.addEventListener('blur', close);
    document.addEventListener('pointerdown', event => {
      if (!list.hidden && !trigger.contains(event.target) && !list.contains(event.target)) close();
    });

    options.forEach((option, index) => {
      option.addEventListener('pointermove', () => {
        if (active !== index) highlight(index);
      });
      option.addEventListener('mousedown', event => event.preventDefault());
      option.addEventListener('click', () => choose(index));
    });

    trigger.addEventListener('keydown', event => {
      const { key } = event;
      if (key === 'Tab') {
        close();
        return;
      }
      if (key === 'Escape') {
        if (list.hidden) return;
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        if (list.hidden) open();
        else choose(active);
        return;
      }
      if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
        event.preventDefault();
        const opening = list.hidden;
        if (opening) open();
        if (key === 'Home') highlight(0);
        else if (key === 'End') highlight(options.length - 1);
        else if (!opening) {
          const direction = key === 'ArrowDown' ? 1 : -1;
          highlight(Math.min(options.length - 1, Math.max(0, active + direction)));
        }
        return;
      }
      if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        if (list.hidden) open();
        typeahead(key);
      }
    });

    return (value, automaticLabel) => {
      selected = options.findIndex(option => option.dataset.value === value);
      const option = options[selected];
      const label = option.firstElementChild.textContent;
      valueLabel.textContent = value === 'auto' ? automaticLabel : option.dataset.short ?? label;
      accessibleValue.textContent = valueLabel.textContent === label ? label : `${valueLabel.textContent} — ${label}`;
      if (option.lang) accessibleValue.lang = option.lang;
      else accessibleValue.removeAttribute('lang');
      options.forEach((option, index) => option.setAttribute('aria-selected', String(index === selected)));
      trigger.disabled = false;
    };
  }

  globalThis.stfMountSelect = mountSelect;
})();

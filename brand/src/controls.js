/* ==========================================================================
   data-mask 共享控件行为（无依赖经典脚本，产品与 styleguide 共用）
   覆盖：自定义 Select、分段切换、开关、密码/清除输入、字数统计、表单校验、
   标签页、手风琴、可关闭标签、Toast、模态框/二次确认、抽屉与动效重放。
   ========================================================================== */
(function () {
  'use strict';

  function getFocusable(root) {
    return Array.prototype.slice.call(
      root.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter(function (el) {
      return !el.hidden && el.getClientRects().length > 0;
    });
  }

  /* ---- 1. 自定义 Select（[data-csel]，支持鼠标/键盘/搜索/清除） ---- */
  function initSelects() {
    var selects = document.querySelectorAll('[data-csel]');
    selects.forEach(function (root) {
      var trigger = root.querySelector('.csel-trigger');
      var valueEl = root.querySelector('.csel-value');
      var clearBtn = root.querySelector('.csel-clear');
      var menu = root.querySelector('.csel-menu');
      var searchInput = root.querySelector('.csel-search');
      var emptyEl = root.querySelector('.csel-empty');
      var options = Array.prototype.slice.call(root.querySelectorAll('.csel-option'));
      if (!trigger || !menu) return;

      var placeholder = root.getAttribute('data-placeholder') || '请选择';
      var activeIndex = -1;

      function visibleOptions() {
        return options.filter(function (o) {
          return !o.hidden && o.getAttribute('aria-disabled') !== 'true';
        });
      }

      function setActive(idx) {
        var list = visibleOptions();
        options.forEach(function (o) { o.classList.remove('is-active'); });
        if (!list.length) { activeIndex = -1; return; }
        activeIndex = (idx + list.length) % list.length;
        list[activeIndex].classList.add('is-active');
        list[activeIndex].scrollIntoView({ block: 'nearest' });
      }

      function syncClear() {
        if (!clearBtn) return;
        var hasVal = !!root.getAttribute('data-value');
        clearBtn.hidden = !hasVal || trigger.disabled;
      }

      function closeMenu(returnFocus) {
        if (menu.hidden) return;
        menu.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        activeIndex = -1;
        options.forEach(function (o) { o.classList.remove('is-active'); });
        if (returnFocus) trigger.focus();
      }

      function openMenu() {
        if (trigger.disabled) return;
        document.querySelectorAll('[data-csel] .csel-menu').forEach(function (m) {
          if (m !== menu && !m.hidden) {
            m.hidden = true;
            var t = m.closest('[data-csel]').querySelector('.csel-trigger');
            if (t) t.setAttribute('aria-expanded', 'false');
          }
        });
        menu.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        if (searchInput) {
          searchInput.value = '';
          filterOptions('');
          searchInput.focus();
        }
        var list = visibleOptions();
        var selIdx = list.findIndex(function (o) { return o.getAttribute('aria-selected') === 'true'; });
        setActive(selIdx >= 0 ? selIdx : 0);
      }

      function selectOption(opt) {
        if (!opt || opt.getAttribute('aria-disabled') === 'true') return;
        options.forEach(function (o) { o.setAttribute('aria-selected', o === opt ? 'true' : 'false'); });
        var val = opt.getAttribute('data-val') || opt.textContent.trim();
        var label = opt.getAttribute('data-label') || opt.textContent.trim();
        root.setAttribute('data-value', val);
        valueEl.textContent = label;
        valueEl.classList.remove('is-placeholder');
        root.classList.remove('is-error');
        syncClear();
        closeMenu(true);
      }

      function filterOptions(q) {
        var needle = q.trim().toLowerCase();
        var shown = 0;
        options.forEach(function (o) {
          var match = !needle || o.textContent.toLowerCase().indexOf(needle) !== -1;
          o.hidden = !match;
          if (match) shown += 1;
        });
        if (emptyEl) emptyEl.hidden = shown > 0;
        setActive(0);
      }

      trigger.addEventListener('click', function () {
        if (menu.hidden) openMenu();
        else closeMenu(false);
      });

      trigger.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (menu.hidden) openMenu();
          else if (e.key === 'ArrowDown') setActive(activeIndex + 1);
          else if (activeIndex >= 0) selectOption(visibleOptions()[activeIndex]);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (menu.hidden) openMenu();
          else setActive(activeIndex - 1);
        } else if (e.key === 'Escape') {
          closeMenu(true);
        }
      });

      if (searchInput) {
        searchInput.addEventListener('input', function () { filterOptions(searchInput.value); });
        searchInput.addEventListener('keydown', function (e) {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIndex + 1); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIndex - 1); }
          else if (e.key === 'Enter') { e.preventDefault(); var list = visibleOptions(); if (list[activeIndex]) selectOption(list[activeIndex]); }
          else if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
        });
      }

      options.forEach(function (opt) {
        opt.addEventListener('click', function () { selectOption(opt); });
      });

      if (clearBtn) {
        clearBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          options.forEach(function (o) { o.setAttribute('aria-selected', 'false'); });
          root.setAttribute('data-value', '');
          valueEl.textContent = placeholder;
          valueEl.classList.add('is-placeholder');
          syncClear();
          trigger.focus();
        });
      }

      document.addEventListener('click', function (e) {
        if (!root.contains(e.target)) closeMenu(false);
      });

      syncClear();
    });
  }

  /* ---- 2. 分段切换与开关 ---- */
  function initSegmentedAndSwitches() {
    document.querySelectorAll('[data-segmented]').forEach(function (group) {
      var btns = Array.prototype.slice.call(group.querySelectorAll('.dm-seg-btn'));
      btns.forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (btn.disabled) return;
          btns.forEach(function (b) {
            var active = b === btn;
            b.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
          var targetId = group.getAttribute('data-status-target');
          if (targetId) {
            var statusEl = document.getElementById(targetId);
            if (statusEl) statusEl.textContent = '当前模式：' + btn.textContent.trim();
          }
        });
      });
    });

    document.querySelectorAll('[data-switch]').forEach(function (sw) {
      sw.addEventListener('click', function () {
        if (sw.disabled) return;
        var next = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', next ? 'true' : 'false');
        var labelId = sw.getAttribute('data-state-label');
        if (labelId) {
          var el = document.getElementById(labelId);
          if (el) el.textContent = next ? '已启用' : '已关闭';
        }
      });
    });

    document.querySelectorAll('input[type="checkbox"][data-indeterminate="true"]').forEach(function (cb) {
      cb.indeterminate = true;
    });
  }

  /* ---- 3. 输入清除、密码显示、字数统计与表单校验 ---- */
  function initInputsAndForms() {
    document.querySelectorAll('[data-clear-input]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var input = btn.closest('.dm-input-wrap').querySelector('input');
        if (!input || input.disabled || input.readOnly) return;
        input.value = '';
        input.focus();
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });

    document.querySelectorAll('[data-toggle-password]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var input = btn.closest('.dm-input-wrap').querySelector('input');
        if (!input || input.disabled) return;
        var reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        btn.setAttribute('aria-pressed', reveal ? 'true' : 'false');
        btn.setAttribute('aria-label', reveal ? '隐藏密钥' : '显示密钥');
      });
    });

    document.querySelectorAll('[data-counter-input]').forEach(function (ta) {
      var counterId = ta.getAttribute('data-counter-input');
      var max = ta.getAttribute('maxlength') || '200';
      var out = document.getElementById(counterId);
      function update() {
        if (out) out.textContent = ta.value.length + ' / ' + max;
      }
      ta.addEventListener('input', update);
      update();
    });

    document.querySelectorAll('[data-demo-form]').forEach(function (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var input = form.querySelector('[data-required-input]');
        var wrap = input ? input.closest('.dm-input-wrap') : null;
        var msg = form.querySelector('[data-form-msg]');
        if (!input || !msg) return;
        if (!input.value.trim()) {
          if (wrap) wrap.classList.add('is-error');
          input.setAttribute('aria-invalid', 'true');
          msg.textContent = '请填写项目名称（例如「项目工作区 A」），不能为空。';
          msg.classList.add('is-error');
          input.focus();
        } else {
          if (wrap) wrap.classList.remove('is-error');
          input.removeAttribute('aria-invalid');
          msg.textContent = '校验通过：已记录本地规则配置。';
          msg.classList.remove('is-error');
        }
      });
    });
  }

  /* ---- 4. 标签页与手风琴 ---- */
  function initTabsAndAccordions() {
    document.querySelectorAll('[data-tabs]').forEach(function (root) {
      var tabs = Array.prototype.slice.call(root.querySelectorAll('[role="tab"]'));
      var panels = Array.prototype.slice.call(root.querySelectorAll('[role="tabpanel"]'));
      function activate(tab) {
        if (tab.disabled) return;
        tabs.forEach(function (t) {
          var on = t === tab;
          t.setAttribute('aria-selected', on ? 'true' : 'false');
          t.tabIndex = on ? 0 : -1;
        });
        panels.forEach(function (p) {
          p.hidden = p.id !== tab.getAttribute('aria-controls');
        });
      }
      tabs.forEach(function (tab, i) {
        tab.addEventListener('click', function () { activate(tab); });
        tab.addEventListener('keydown', function (e) {
          var enabled = tabs.filter(function (t) { return !t.disabled; });
          var pos = enabled.indexOf(tab);
          if (e.key === 'ArrowRight') { e.preventDefault(); var n = enabled[(pos + 1) % enabled.length]; activate(n); n.focus(); }
          else if (e.key === 'ArrowLeft') { e.preventDefault(); var p = enabled[(pos - 1 + enabled.length) % enabled.length]; activate(p); p.focus(); }
          else if (e.key === 'Home') { e.preventDefault(); activate(enabled[0]); enabled[0].focus(); }
          else if (e.key === 'End') { e.preventDefault(); activate(enabled[enabled.length - 1]); enabled[enabled.length - 1].focus(); }
        });
      });
    });

    document.querySelectorAll('[data-accordion]').forEach(function (acc) {
      var single = acc.getAttribute('data-accordion') === 'single';
      var triggers = Array.prototype.slice.call(acc.querySelectorAll('.dm-acc-trigger'));
      triggers.forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (btn.disabled) return;
          var expanded = btn.getAttribute('aria-expanded') === 'true';
          if (single && !expanded) {
            triggers.forEach(function (other) {
              if (other !== btn) {
                other.setAttribute('aria-expanded', 'false');
                var p = document.getElementById(other.getAttribute('aria-controls'));
                if (p) p.hidden = true;
              }
            });
          }
          btn.setAttribute('aria-expanded', expanded ? 'false' : 'true');
          var panel = document.getElementById(btn.getAttribute('aria-controls'));
          if (panel) panel.hidden = expanded;
        });
      });
    });
  }

  /* ---- 5. 表格排序、分页、可关闭标签、按钮加载态与提示条关闭 ---- */
  function initDataAndFeedback() {
    document.querySelectorAll('[data-sort-table]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var th = btn.closest('th');
        var table = btn.closest('table');
        var tbody = table.querySelector('tbody');
        var col = Array.prototype.indexOf.call(th.parentElement.children, th);
        var asc = th.getAttribute('aria-sort') !== 'ascending';
        th.parentElement.querySelectorAll('th').forEach(function (h) { h.removeAttribute('aria-sort'); });
        th.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
        var rows = Array.prototype.slice.call(tbody.querySelectorAll('tr'));
        rows.sort(function (a, b) {
          var av = a.children[col].textContent.trim();
          var bv = b.children[col].textContent.trim();
          var an = parseFloat(av), bn = parseFloat(bv);
          if (!isNaN(an) && !isNaN(bn)) return asc ? an - bn : bn - an;
          return asc ? av.localeCompare(bv, 'zh-CN') : bv.localeCompare(av, 'zh-CN');
        });
        rows.forEach(function (r) { tbody.appendChild(r); });
      });
    });

    document.querySelectorAll('[data-pagination]').forEach(function (nav) {
      var btns = Array.prototype.slice.call(nav.querySelectorAll('[data-page]'));
      btns.forEach(function (btn) {
        btn.addEventListener('click', function () {
          btns.forEach(function (b) { b.removeAttribute('aria-current'); });
          btn.setAttribute('aria-current', 'page');
        });
      });
    });

    document.querySelectorAll('[data-dismiss-target]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var target = btn.closest(btn.getAttribute('data-dismiss-target'));
        if (target) target.hidden = true;
      });
    });

    document.querySelectorAll('[data-restore-group]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var sel = btn.getAttribute('data-restore-group');
        document.querySelectorAll(sel).forEach(function (el) { el.hidden = false; });
      });
    });

    document.querySelectorAll('[data-loading-demo]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.classList.contains('is-loading')) return;
        var orig = btn.innerHTML;
        btn.classList.add('is-loading');
        btn.setAttribute('aria-busy', 'true');
        btn.innerHTML = '<span class="dm-spin" aria-hidden="true"></span><span>处理中…</span>';
        setTimeout(function () {
          btn.classList.remove('is-loading');
          btn.removeAttribute('aria-busy');
          btn.innerHTML = orig;
        }, 900);
      });
    });
  }

  /* ---- 6. 模态框、二次确认、抽屉与焦点回焦 ---- */
  function initDialogs() {
    var activeDialog = null;
    var opener = null;

    function closeDialog() {
      if (!activeDialog) return;
      activeDialog.hidden = true;
      activeDialog = null;
      if (opener && opener.focus) opener.focus();
      opener = null;
    }

    document.querySelectorAll('[data-open-dialog]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-open-dialog');
        var dlg = document.getElementById(id);
        if (!dlg) return;
        opener = btn;
        activeDialog = dlg;
        dlg.hidden = false;
        var focusables = getFocusable(dlg);
        if (focusables.length) focusables[0].focus();
      });
    });

    document.querySelectorAll('[data-close-dialog]').forEach(function (btn) {
      btn.addEventListener('click', closeDialog);
    });

    document.querySelectorAll('.dm-overlay, .dm-drawer-overlay').forEach(function (ov) {
      ov.addEventListener('click', function (e) {
        if (e.target === ov) closeDialog();
      });
    });

    document.addEventListener('keydown', function (e) {
      if (!activeDialog) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDialog();
      } else if (e.key === 'Tab') {
        var focusables = getFocusable(activeDialog);
        if (!focusables.length) return;
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });
  }

  /* ---- 7. Toast 全局提示与动效重放 ---- */
  function initToastsAndMotion() {
    var region = document.getElementById('dm-toast-region');
    if (!region) {
      region = document.createElement('div');
      region.id = 'dm-toast-region';
      region.className = 'dm-toast-region';
      region.setAttribute('aria-live', 'polite');
      document.body.appendChild(region);
    }

    document.querySelectorAll('[data-toast-msg]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var tone = btn.getAttribute('data-toast-tone') || 'success';
        var msg = btn.getAttribute('data-toast-msg') || '本地操作已完成。';
        var el = document.createElement('div');
        el.className = 'dm-toast' + (tone !== 'success' ? ' dm-toast-' + tone : '');
        el.setAttribute('role', 'status');
        var span = document.createElement('span');
        span.textContent = msg;
        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'dm-btn dm-btn-ghost dm-btn-sm';
        close.textContent = '关闭';
        close.addEventListener('click', function () { el.remove(); });
        el.append(span, close);
        region.appendChild(el);
        setTimeout(function () { if (el.parentElement) el.remove(); }, 3500);
      });
    });

    document.querySelectorAll('[data-replay-motion]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var target = document.getElementById(btn.getAttribute('data-replay-motion'));
        if (!target) return;
        target.classList.remove('is-replaying');
        void target.offsetWidth;
        target.classList.add('is-replaying');
      });
    });

    document.querySelectorAll('[data-sim-upload]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var out = document.getElementById(btn.getAttribute('data-sim-upload'));
        if (out) out.textContent = '本地已载入示例文档：项目文档样本.docx（未发生任何网络请求）';
      });
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initSelects();
    initSegmentedAndSwitches();
    initInputsAndForms();
    initTabsAndAccordions();
    initDataAndFeedback();
    initDialogs();
    initToastsAndMotion();
  });
})();

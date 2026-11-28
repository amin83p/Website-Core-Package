(function (global) {
  'use strict';

  let customFormatMessageBody = null;

  function htmlEscape(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function plainTextFromHtml(value) {
    return String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function messageUsesRenderableHtml(value) {
    const text = String(value || '');
    if (!text) return false;
    if (/<[a-z][\s\S]*?>/i.test(text)) return true;
    return /&lt;(br|b|strong|i|em|ul|ol|li|p|a)\b/i.test(text);
  }

  function decodeEntityEncodedSafeTags(raw) {
    return String(raw ?? '')
      .replace(/&lt;b&gt;/gi, '<b>')
      .replace(/&lt;\/b&gt;/gi, '</b>')
      .replace(/&lt;strong&gt;/gi, '<strong>')
      .replace(/&lt;\/strong&gt;/gi, '</strong>')
      .replace(/&lt;i&gt;/gi, '<i>')
      .replace(/&lt;\/i&gt;/gi, '</i>')
      .replace(/&lt;em&gt;/gi, '<em>')
      .replace(/&lt;\/em&gt;/gi, '</em>')
      .replace(/&lt;ul&gt;/gi, '<ul>')
      .replace(/&lt;\/ul&gt;/gi, '</ul>')
      .replace(/&lt;ol&gt;/gi, '<ol>')
      .replace(/&lt;\/ol&gt;/gi, '</ol>')
      .replace(/&lt;li&gt;/gi, '<li>')
      .replace(/&lt;\/li&gt;/gi, '</li>')
      .replace(/&lt;p\b[^&]*&gt;/gi, function (token) {
        return token.replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      })
      .replace(/&lt;\/p&gt;/gi, '</p>')
      .replace(/&lt;br\s*\/?&gt;/gi, '<br>');
  }

  function formatRichServerMessageHtml(value) {
    const raw = String(value ?? '');
    if (!raw) return '';
    if (/<[a-z][\s\S]*?>/i.test(raw)) return raw;
    if (/&lt;(br|b|strong|i|em|ul|ol|li|p|a)\b/i.test(raw)) {
      return decodeEntityEncodedSafeTags(raw);
    }
    return htmlEscape(raw);
  }

  function defaultResolveMessageBody(message, options) {
    const opts = options && typeof options === 'object' ? options : {};
    if (opts.html === false) return htmlEscape(String(message || ''));
    const useHtml = opts.html === true || messageUsesRenderableHtml(message);
    return useHtml ? formatRichServerMessageHtml(message) : htmlEscape(String(message || ''));
  }

  function resolveMessageBody(message, options) {
    if (typeof customFormatMessageBody === 'function') {
      return customFormatMessageBody(message, options || {});
    }
    return defaultResolveMessageBody(message, options || {});
  }

  function normalizeIcon(iconOrType) {
    const token = String(iconOrType || 'info').trim().toLowerCase();
    if (['info', 'success', 'warning', 'error', 'question'].includes(token)) return token;
    if (token === 'danger') return 'error';
    return 'info';
  }

  function defaultButtonClass(icon) {
    if (icon === 'error') return 'btn-danger';
    if (icon === 'warning') return 'btn-warning';
    if (icon === 'success') return 'btn-success';
    return 'btn-primary';
  }

  async function showAlert(title, iconOrType, message, options = {}) {
    const icon = normalizeIcon(iconOrType);
    const buttons = Array.isArray(options.buttons) && options.buttons.length
      ? options.buttons
      : [{ text: String(options.okText || 'OK').trim() || 'OK', class: options.buttonClass || defaultButtonClass(icon) }];

    if (typeof global.showMessageModal === 'function') {
      const modalOptions = {
        title: String(title || 'Message'),
        icon,
        message: String(message || ''),
        buttons
      };
      if (options.size) modalOptions.size = options.size;
      if (options.html !== undefined) modalOptions.html = options.html;
      await global.showMessageModal(modalOptions);
      return;
    }
    const body = resolveMessageBody(message, options);
    const plain = options.html ? plainTextFromHtml(body) : String(message || '');
    global.alert(plain || String(title || 'Message'));
  }

  async function showConfirm(message, title = 'Confirm', options = {}) {
    const icon = normalizeIcon(options.icon || 'warning');
    const cancelText = String(options.cancelText || 'Cancel').trim() || 'Cancel';
    const confirmText = String(options.confirmText || 'Confirm').trim() || 'Confirm';

    if (typeof global.showMessageModal === 'function') {
      const modalOptions = {
        title: String(title || 'Confirm'),
        icon,
        message: String(message || ''),
        size: options.size || 'md',
        buttons: [
          { text: cancelText, class: String(options.cancelClass || 'btn-secondary').trim() || 'btn-secondary' },
          {
            text: confirmText,
            class: String(
              options.confirmClass || (icon === 'warning' ? 'btn-warning' : 'btn-primary')
            ).trim() || 'btn-primary'
          }
        ]
      };
      if (options.html !== undefined) modalOptions.html = options.html;
      const result = await global.showMessageModal(modalOptions);
      return result === confirmText || result === true;
    }
    const body = resolveMessageBody(message, options);
    const plain = options.html ? plainTextFromHtml(body) : String(message || '');
    return global.confirm(plain || String(title || 'Confirm'));
  }

  function createClaimManagerMessaging() {
    return {
      showMsg: (title, iconOrType, message, options) => showAlert(title, iconOrType, message, options),
      showConfirm: (message, title, options) => showConfirm(message, title, options)
    };
  }

  function configure(options) {
    options = options && typeof options === 'object' ? options : {};
    if (typeof options.formatMessageBody === 'function') {
      customFormatMessageBody = options.formatMessageBody;
    }
  }

  global.SchoolMessageUi = {
    configure,
    normalizeIcon,
    htmlEscape,
    messageUsesRenderableHtml,
    formatRichServerMessageHtml,
    resolveMessageBody,
    formatMessageBody: resolveMessageBody,
    showAlert,
    showConfirm,
    createClaimManagerMessaging
  };
})(typeof window !== 'undefined' ? window : global);
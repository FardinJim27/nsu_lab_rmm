/**
 * Extension Error Guard
 * Suppresses third-party browser extension errors (MetaMask, Web3 wallet injection,
 * and extension messaging port disconnects) from bubbling to the application window
 * or causing uncaught promise rejections in sandboxed iframe previews.
 */
(function() {
  'use strict';

  function isExtensionError(err) {
    if (!err) return false;
    var s = '';
    if (typeof err === 'string') {
      s = err;
    } else if (err.message || err.description) {
      s = (err.message || '') + ' ' + (err.description || '') + ' ' + (err.stack || '');
    } else {
      try { s = String(err); } catch (e) { s = ''; }
    }
    s = s.toLowerCase();
    return s.includes('metamask') ||
           s.includes('failed to connect to metamask') ||
           s.includes('ethereum') ||
           s.includes('web3') ||
           s.includes('evm-provider') ||
           s.includes('chrome-extension://') ||
           s.includes('moz-extension://') ||
           s.includes('safari-extension://') ||
           s.includes('extension context invalidated') ||
           s.includes('could not establish connection') ||
           s.includes('receiving end does not exist');
  }

  // Intercept unhandled promise rejections in the capture phase
  window.addEventListener('unhandledrejection', function(event) {
    if (isExtensionError(event.reason)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return true;
    }
  }, true);

  // Intercept uncaught window errors in the capture phase
  window.addEventListener('error', function(event) {
    if (isExtensionError(event.error) || isExtensionError(event.message) || isExtensionError(event.filename)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return true;
    }
  }, true);

  // Safeguard window.onerror fallback
  var origOnError = window.onerror;
  window.onerror = function(msg, url, line, col, error) {
    if (isExtensionError(msg) || isExtensionError(url) || isExtensionError(error)) {
      return true;
    }
    if (typeof origOnError === 'function') {
      return origOnError.apply(this, arguments);
    }
    return false;
  };
})();

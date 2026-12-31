'use strict';

function bootPostTrainingSurveyAddressFields() {
  if (typeof window.CanadianAddressFields === 'undefined') return;
  window.CanadianAddressFields.initAllCanadianAddressBlocks();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootPostTrainingSurveyAddressFields);
} else {
  bootPostTrainingSurveyAddressFields();
}
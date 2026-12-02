'use strict';

function quoteIcon() {
  return 'bi-quote';
}

function attributionIcon() {
  return 'bi-person-lines-fill';
}

function sourceIcon() {
  return 'bi-journal-text';
}

/** Legacy widget hooks map to quote styling. */
function wordTypeIcon() {
  return quoteIcon();
}

function difficultyIcon() {
  return 'bi-lightbulb';
}

module.exports = {
  quoteIcon,
  attributionIcon,
  sourceIcon,
  wordTypeIcon,
  difficultyIcon
};
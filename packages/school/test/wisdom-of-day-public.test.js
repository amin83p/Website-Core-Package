'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..', '..', '..');

function testPublicCssMirrored() {
  const pkgCss = path.join(repoRoot, 'packages', 'school', 'public', 'styles', 'wisdomOfDayPublicPage.css');
  const servedCss = path.join(repoRoot, 'public', 'styles', 'wisdomOfDayPublicPage.css');
  assert.ok(fs.existsSync(pkgCss));
  assert.ok(fs.existsSync(servedCss));
}

function testPublicViewQuoteFields() {
  const view = fs.readFileSync(path.join(repoRoot, 'MVC', 'views', 'wisdomOfTheDay.ejs'), 'utf8');
  assert.match(view, /entry\.quoteText/);
  assert.match(view, /entry\.contextNote/);
  assert.match(view, /entry\.attributionName/);
  assert.match(view, /data-wotd-reaction-panel/);
}

function testHomeIntegration() {
  const homeCtrl = fs.readFileSync(path.join(repoRoot, 'MVC', 'controllers', 'homeController.js'), 'utf8');
  assert.match(homeCtrl, /wisdomOfDayController\.getPublicDailyPayload/);
  assert.match(homeCtrl, /wordOfDayController\.getPublicDailyPayload/);
  assert.doesNotMatch(homeCtrl, /wordOfDayPublicSourceOrgId[\s\S]{0,120}wisdomHomeOrgId/);
  const index = fs.readFileSync(path.join(repoRoot, 'MVC', 'views', 'index.ejs'), 'utf8');
  assert.match(index, /wisdomOfDay\/partials\/widget/);
  assert.match(index, /home-daily-widgets/);
  assert.match(index, /wisdomOfDayWidgetVariant: 'banner'/);
  assert.match(homeCtrl, /homePage\.css/);
  const homeStyles = fs.readFileSync(path.join(repoRoot, 'public', 'styles', 'homePage.css'), 'utf8');
  assert.match(homeStyles, /wotd-home-pte-banner/);
  const widget = fs.readFileSync(
    path.join(repoRoot, 'packages', 'school', 'MVC', 'views', 'school', 'wisdomOfDay', 'partials', 'widget.ejs'),
    'utf8'
  );
  assert.match(widget, /sectionSymbolIcon/);
  assert.match(widget, /wisdomOfDaySectionIcon/);
}

testPublicCssMirrored();
testPublicViewQuoteFields();
testHomeIntegration();
console.log('wisdom-of-day-public.test.js: ok');

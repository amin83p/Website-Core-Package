const test = require('node:test');
const assert = require('node:assert/strict');

const reportTemplateAiBindingService = require('../MVC/services/school/reportTemplateAiBindingService');

const prefillCatalog = {
  common: [{ key: 'teacher_name' }, { key: 'class_name' }]
};

test('normalizeAiServicesFromBody parses JSON rows', () => {
  const rows = reportTemplateAiBindingService.normalizeAiServicesFromBody({
    aiServicesJson: JSON.stringify([
      {
        id: 'ai_1',
        serviceKey: 'school.report_review',
        isActive: true,
        inputBindings: {
          report_text: { source: 'field', value: 'summary_field' }
        }
      }
    ])
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].serviceKey, 'school.report_review');
  assert.equal(rows[0].inputBindings.report_text.source, 'field');
});

test('validateAiServicesForTemplate rejects unknown field id', () => {
  const { errors } = reportTemplateAiBindingService.validateAiServicesForTemplate({
    schema: { fields: [{ id: 'known_field' }] },
    aiServices: [{
      serviceKey: 'school.report_review',
      inputBindings: { report_text: { source: 'field', value: 'missing_field' } }
    }]
  }, { strict: true, prefillCatalog });
  assert.ok(errors.length > 0);
  assert.match(errors[0], /missing_field/);
});

test('resolveInputsForService maps field prefill static and empty', () => {
  const row = {
    inputBindings: {
      a: { source: 'field', value: 'fld' },
      b: { source: 'prefill', value: 'teacher_name' },
      c: { source: 'static', value: 'hello' },
      d: { source: 'empty', value: '' }
    }
  };
  const definition = {
    inputs: [
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
      { id: 'd' }
    ]
  };
  const merged = { fld: 'Field value', teacher_name: 'ignored' };
  const resolved = reportTemplateAiBindingService.resolveInputsForService(row, definition, merged, { teacher_name: 'Prof' });
  assert.equal(resolved.a, 'Field value');
  assert.equal(resolved.b, 'Prof');
  assert.equal(resolved.c, 'hello');
  assert.equal(resolved.d, '');
});

test('buildMatrixAiAssistDataSources resolves common shared fields and prefill bindings', () => {
  const template = {
    schema: {
      fields: [
        { id: 'shared_goal', sharedAcrossStudents: true },
        { id: 'class_note' }
      ]
    }
  };
  const bindingRow = {
    inputBindings: {
      from_shared: { source: 'field', value: 'shared_goal' },
      from_prefill: { source: 'prefill', value: 'teacher_name' }
    }
  };
  const definition = {
    inputs: [{ id: 'from_shared' }, { id: 'from_prefill' }]
  };
  const matrix = {
    sharedFields: [{ id: 'shared_goal', value: 'Shared text' }],
    commonFields: [{ id: 'class_note', value: 'Common note' }],
    rows: [{
      answers: {},
      calculationPrefill: { teacher_name: 'Ms Smith' }
    }]
  };
  const { merged, prefill } = reportTemplateAiBindingService.buildMatrixAiAssistDataSources(matrix, template, {});
  assert.equal(prefill.teacher_name, 'Ms Smith');
  assert.equal(merged.shared_goal, 'Shared text');
  assert.equal(merged.class_note, 'Common note');
  const resolved = reportTemplateAiBindingService.resolveInputsForService(bindingRow, definition, merged, prefill);
  assert.equal(resolved.from_shared, 'Shared text');
  assert.equal(resolved.from_prefill, 'Ms Smith');
});

test('buildMatrixRowPrefillForAssist includes student_full_name from prefillSnapshot not only calculationPrefill', () => {
  const template = { schema: { fields: [] } };
  const row = {
    studentId: 'STU-1',
    studentName: 'Ada Lovelace',
    calculationPrefill: {},
    prefillSnapshot: { student_full_name: 'Ada M Lovelace', class_name: 'ESL 101' },
    answers: {}
  };
  const prefill = reportTemplateAiBindingService.buildMatrixRowPrefillForAssist(row, template);
  assert.equal(prefill.student_full_name, 'Ada M Lovelace');
  const bindingRow = {
    inputBindings: { student_name: { source: 'prefill', value: 'student_full_name' } }
  };
  const definition = { inputs: [{ id: 'student_name' }] };
  const resolved = reportTemplateAiBindingService.resolveInputsForService(bindingRow, definition, {}, prefill);
  assert.equal(resolved.student_name, 'Ada M Lovelace');
});

test('resolveInputsForService prefill student_full_name falls back to studentName synonyms', () => {
  const bindingRow = { inputBindings: { student_name: { source: 'prefill', value: 'student_full_name' } } };
  const definition = { inputs: [{ id: 'student_name' }] };
  const resolved = reportTemplateAiBindingService.resolveInputsForService(
    bindingRow,
    definition,
    { student_display_name: 'Display Name' },
    {}
  );
  assert.equal(resolved.student_name, 'Display Name');
});

test('analyzeAiAssistContexts blocks matrix when private field binding exists', () => {
  const template = {
    schema: {
      fields: [
        { id: 'shared_note', sharedAcrossStudents: true },
        { id: 'student_goal' }
      ]
    },
    aiServices: [
      {
        id: 'ai_matrix_ok',
        serviceKey: 'school.report_review',
        isActive: true,
        inputBindings: { report_text: { source: 'field', value: 'shared_note' } }
      },
      {
        id: 'ai_private',
        serviceKey: 'school.bimpr_goals_checker',
        isActive: true,
        inputBindings: { goals: { source: 'field', value: 'student_goal' } }
      }
    ]
  };
  const analysis = reportTemplateAiBindingService.analyzeAiAssistContexts(template);
  assert.equal(analysis.instanceAllowed, true);
  assert.equal(analysis.matrixAllowed, false);
  assert.match(analysis.matrixBlockedReason, /private/i);
});

test('analyzeAiAssistContexts allows matrix for read-only common field bindings', () => {
  const template = {
    schema: {
      fields: [
        { id: 'classEffort', readOnly: true },
        { id: 'private_notes' }
      ]
    },
    aiServices: [{
      id: 'ai_1',
      serviceKey: 'school.report_review',
      isActive: true,
      inputBindings: { report_text: { source: 'field', value: 'classEffort' } }
    }]
  };
  const analysis = reportTemplateAiBindingService.analyzeAiAssistContexts(template);
  assert.equal(analysis.matrixAllowed, true);
});

test('analyzeAiAssistContexts allows matrix when only shared field bindings', () => {
  const template = {
    schema: {
      fields: [{ id: 'shared_note', sharedAcrossStudents: true }]
    },
    aiServices: [{
      id: 'ai_1',
      serviceKey: 'school.report_review',
      isActive: true,
      inputBindings: { report_text: { source: 'field', value: 'shared_note' } }
    }]
  };
  const analysis = reportTemplateAiBindingService.analyzeAiAssistContexts(template);
  assert.equal(analysis.matrixAllowed, true);
  assert.equal(analysis.instanceAllowed, true);
});

test('extractReportOutputUi reads x-reportUi from json schema', () => {
  const pack = reportTemplateAiBindingService.extractReportOutputUi({
    mode: 'json',
    jsonSchema: {
      type: 'object',
      properties: { goal_1: { type: 'string' } },
      'x-reportUi': {
        layout: 'sections',
        sections: [
          { resultKey: 'goal_1', title: 'Goal 1', actions: ['copy', 'apply'], inputId: 'goal_1' }
        ]
      }
    }
  });
  assert.equal(pack.outputMode, 'json');
  assert.equal(pack.reportUi.layout, 'sections');
  assert.equal(pack.reportUi.sections.length, 1);
  assert.deepEqual(pack.reportUi.sections[0].actions, ['copy', 'apply']);
});

test('buildCatalogEntryFromBinding includes outputMode and reportUi', () => {
  const entry = reportTemplateAiBindingService.buildCatalogEntryFromBinding(
    {
      id: 'ai_bimpr',
      serviceKey: 'school.bimpr_goals_checker',
      inputBindings: { goal_1: { source: 'field', value: 'futuregoal_listening' } }
    },
    {
      prompt: { userPromptTemplate: 'Goals {{goal_1}}' },
      inputs: [{ id: 'goal_1', type: 'textarea', label: 'Goal 1' }],
      output: {
        mode: 'json',
        jsonSchema: {
          type: 'object',
          properties: { goal_1: { type: 'string' } },
          'x-reportUi': {
            layout: 'sections',
            sections: [{
              resultKey: 'goal_1',
              title: 'Goal 1',
              actions: ['apply'],
              inputId: 'goal_1',
              valueField: 'revised',
              changeTypeField: 'changeType',
              changeSummaryField: 'changeSummary'
            }]
          }
        }
      }
    }
  );
  assert.ok(entry);
  assert.equal(entry.outputMode, 'json');
  assert.equal(entry.reportUi.sections[0].resultKey, 'goal_1');
  assert.equal(entry.reportUi.sections[0].valueField, 'revised');
  assert.ok(Array.isArray(entry.displayUnits));
  assert.equal(entry.displayUnits[0].applyBindingKey, 'goal_1.revised');
});

test('buildCatalogEntryFromBinding omits inputs hidden on template', () => {
  const definition = {
    prompt: { userPromptTemplate: 'x' },
    inputs: [
      { id: 'required_a', required: true },
      { id: 'optional_b', required: false },
      { id: 'optional_c', required: false }
    ],
    output: { mode: 'json', jsonSchema: { type: 'object', properties: {} } }
  };
  const entry = reportTemplateAiBindingService.buildCatalogEntryFromBinding(
    {
      id: 'ai_1',
      serviceKey: 'school.report_review',
      inputBindings: {
        required_a: { source: 'static', value: 'yes' },
        optional_b: { source: 'static', value: 'no', hiddenFromUser: true },
        optional_c: { source: 'empty', value: '' }
      }
    },
    definition
  );
  assert.ok(entry);
  assert.deepEqual(entry.inputs.map((row) => row.id), ['required_a', 'optional_c']);
});

test('validateAiServicesForTemplate rejects hidden required input', () => {
  const { errors } = reportTemplateAiBindingService.validateAiServicesForTemplate({
    schema: { fields: [] },
    aiServices: [{
      serviceKey: 'school.report_review',
      inputBindings: {
        report_text: { source: 'static', value: 'x', hiddenFromUser: true }
      }
    }]
  }, {
    strict: true,
    prefillCatalog,
    definitionsByKey: {
      'school.report_review': {
        inputs: [{ id: 'report_text', required: true }],
        outputs: []
      }
    }
  });
  assert.ok(errors.some((msg) => /cannot be hidden/i.test(msg)));
});

test('normalizeBindingRow preserves hiddenFromUser', () => {
  const row = reportTemplateAiBindingService.normalizeStoredAiServices([{
    serviceKey: 'school.report_review',
    inputBindings: { a: { source: 'empty', hiddenFromUser: true } }
  }])[0];
  assert.equal(row.inputBindings.a.hiddenFromUser, true);
});

test('listActiveBindings skips inactive rows', () => {
  const rows = reportTemplateAiBindingService.listActiveBindings({
    aiServices: [
      { serviceKey: 'school.report_review', isActive: true },
      { serviceKey: 'school.bimpr_goals_checker', isActive: false }
    ]
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].serviceKey, 'school.report_review');
});
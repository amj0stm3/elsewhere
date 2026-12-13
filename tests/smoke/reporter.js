export default class SmokeReporter {
  onBegin(config, suite) {
    console.log(`Проверок Playwright: ${suite.allTests().length}`);
  }

  // Use only source-defined titles. Errors, attachments and worker output can include browser data.
  onStepEnd(test, result, step) {
    if (step.category === 'test.step' && step.error) {
      console.error(`Сбой шага: ${step.title}`);
    }
  }

  onTestEnd(test, result) {
    console.log(`${result.status}: ${test.title}`);
  }

  onError() {
    console.error('Ошибка запуска Playwright.');
  }

  onEnd(result) {
    console.log(`Playwright: ${result.status}`);
  }
}

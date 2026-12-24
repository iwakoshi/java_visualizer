import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import TimelineView from '../../src/ui/timeline/TimelineView.svelte';
import { jvContext } from './helpers/jv.svelte';

function mk(over: Parameters<typeof jvContext>[0] = {}) {
  const { ctx, context } = jvContext(over);
  const r = render(TimelineView, { context });
  return { ...r, ctx };
}

const PREFIX = 'java "-XX:StartFlightRecording:filename=app.jfr,settings=';
const COMMANDS = {
  Tudo: `${PREFIX}default,jdk.Compilation#threshold=0ms,jdk.SafepointBegin#threshold=0ms,jdk.ClassLoad#enabled=true" -jar app.jar`,
  default: `${PREFIX}default" -jar app.jar`,
  profile: `${PREFIX}profile" -jar app.jar`,
};
const NATIVE = 'native-image --enable-monitoring=jfr …\n./app -XX:StartFlightRecording=filename=app.jfr';

describe('TimelineView frame', () => {
  it('counts what the chosen recording keeps', async () => {
    const { getByTestId, getByRole } = mk({ mode: 'timeline', lane: 'traditional' });
    expect(getByTestId('timeline-count').textContent).toBe('174 eventos na execução');
    await fireEvent.click(getByRole('button', { name: 'default' }));
    expect(getByTestId('timeline-count').textContent).toBe('Com default: 18 eventos gravados, 156 de fora');
    expect(getByTestId('timeline-command').textContent).toContain('settings=default');
  });

  it('gives the command of each choice on a JVM lane, with no native note', async () => {
    const { getByTestId, getByRole, queryByRole, ctx } = mk({ lane: 'quarkus-jvm' });
    for (const [name, command] of Object.entries(COMMANDS)) {
      await fireEvent.click(getByRole('button', { name }));
      expect(getByTestId('timeline-command').textContent, name).toBe(command);
    }
    expect(ctx.config.rec).toBe('profile');
    expect(queryByRole('link')).toBeNull();
  });

  it('on the native lane, every choice gives the build option and the run one, with the GraalVM docs', async () => {
    const { getByTestId, getByRole } = mk({ lane: 'native' });
    for (const name of Object.keys(COMMANDS)) {
      await fireEvent.click(getByRole('button', { name }));
      expect(getByTestId('timeline-command').textContent, name).toBe(NATIVE);
    }
    expect(getByTestId('timeline-count').textContent).toMatch(/^Com profile: \d+ eventos gravados, \d+ de fora$/);
    expect(getByRole('link').getAttribute('href'))
      .toBe('https://www.graalvm.org/latest/reference-manual/native-image/debugging-and-diagnostics/JFR/');
  });

  it('marks the chosen recording and window, and writes them to the config', async () => {
    const { getByTestId, getByRole, ctx } = mk();
    const pressed = (id: string) => Array.from(getByTestId(id).querySelectorAll('button'), (b) => `${b.textContent!.trim()}:${b.getAttribute('aria-pressed')}`);
    expect(pressed('timeline-rec')).toEqual(['Tudo:true', 'default:false', 'profile:false']);
    expect(pressed('timeline-win')).toEqual(['2 s:false', '10 s:true', '30 s:false']);
    await fireEvent.click(getByRole('button', { name: '30 s' }));
    expect(ctx.config.win).toBe(30);
    expect(pressed('timeline-win')).toEqual(['2 s:false', '10 s:false', '30 s:true']);
    expect(getByRole('group', { name: 'Janela' })).toBe(getByTestId('timeline-win'));
    expect(getByRole('group', { name: 'O que o JFR gravaria' })).toBe(getByTestId('timeline-rec'));
  });

  it('follows the lane selector and the language, and says the values are illustrative', async () => {
    const { getByTestId, getByRole, getByText, ctx } = mk({ lane: 'traditional' });
    expect(getByText('valores ilustrativos, não benchmark')).toBeTruthy();
    await fireEvent.click(getByRole('button', { name: 'Quarkus native (GraalVM AOT)' }));
    expect(ctx.config.lane).toBe('native');
    expect(getByTestId('timeline-count').textContent).not.toContain('174');
    ctx.config.lang = 'en';
    ctx.config.rec = 'default';
    await tick();
    expect(getByTestId('timeline-count').textContent).toMatch(/^With default: \d+ events recorded, \d+ left out$/);
    expect(getByRole('group', { name: 'Window' })).toBeTruthy();
    expect(getByRole('button', { name: 'Everything' })).toBeTruthy();
  });
});

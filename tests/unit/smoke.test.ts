import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import App from '../../src/ui/App.svelte';

describe('App', () => {
  it('renders the root element', () => {
    const { getByTestId } = render(App, { embed: false });
    expect(getByTestId('app-root')).toBeTruthy();
  });
});

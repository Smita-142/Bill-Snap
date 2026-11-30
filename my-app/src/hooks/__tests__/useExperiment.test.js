// @jest-environment jsdom
import React from 'react';
import { render, act, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';

global.fetch = jest.fn(() => Promise.resolve({ ok: true }));

const EXPERIMENT_FLAG = 'bill_privacy_flow';

let mockFlagsmith;
let mockLiveFlag;

jest.mock('@flagsmith/flagsmith/react', () => ({
  useFlagsmith: () => mockFlagsmith,
  useFlags: () => ({ [EXPERIMENT_FLAG]: { enabled: true, variant: 'control' } }),
}));

import { useExperiment } from '../useExperiment';

function TestComponent({ userId }) {
  const { variant, experimentId } = useExperiment(userId);
  return (
    <div>
      <span data-testid="variant">{variant}</span>
      <span data-testid="eid">{experimentId}</span>
    </div>
  );
}

afterEach(() => {
  cleanup();
  jest.clearAllMocks();
});

describe('useExperiment hook exposure logic', () => {
  beforeEach(() => {
    mockLiveFlag = undefined;
    mockFlagsmith = {
      identify: jest.fn(() => Promise.resolve()),
      getExperimentFlag: jest.fn(),
      getAllFlags: jest.fn(() => mockLiveFlag),
    };
  });

  test('records exposure for enrolled user with server‑assigned variant', async () => {
    mockLiveFlag = { enabled: true, variant: 'guided_review', experiment: { inExperiment: true } };
    await act(async () => {
      render(<TestComponent userId="user-1" />);
    });
    await act(async () => {});
    expect(mockFlagsmith.identify).toHaveBeenCalled();
    expect(mockFlagsmith.getExperimentFlag).toHaveBeenCalledWith(EXPERIMENT_FLAG);
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.variant).toBe('guided_review');
    expect(body.event_name).toBe('$flag_exposure');
  });

  test('does not record exposure when user not enrolled', async () => {
    mockLiveFlag = { enabled: true, variant: 'guided_review', experiment: { inExperiment: false } };
    await act(async () => {
      render(<TestComponent userId="user-2" />);
    });
    await act(async () => {});
    expect(fetch).not.toHaveBeenCalled();
  });

  test('does not record exposure when flag disabled', async () => {
    mockLiveFlag = { enabled: false, variant: 'guided_review', experiment: { inExperiment: true } };
    await act(async () => {
      render(<TestComponent userId="user-3" />);
    });
    await act(async () => {});
    expect(fetch).not.toHaveBeenCalled();
  });

  test('does not record exposure when variant missing', async () => {
    mockLiveFlag = { enabled: true, variant: undefined, experiment: { inExperiment: true } };
    await act(async () => {
      render(<TestComponent userId="user-4" />);
    });
    await act(async () => {});
    expect(fetch).not.toHaveBeenCalled();
  });

  test('exposure recorded once despite re‑render with same identity', async () => {
    mockLiveFlag = { enabled: true, variant: 'guided_review', experiment: { inExperiment: true } };
    const { rerender } = render(<TestComponent userId="user-5" />);
    await act(async () => {});
    rerender(<TestComponent userId="user-5" />);
    await act(async () => {});
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('exposure recorded again when identity changes', async () => {
    mockLiveFlag = { enabled: true, variant: 'guided_review', experiment: { inExperiment: true } };
    const { rerender } = render(<TestComponent userId="user-A" />);
    await act(async () => {});
    rerender(<TestComponent userId="user-B" />);
    await act(async () => {});
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test('waits for flag to become available after identify', async () => {
    mockLiveFlag = undefined;
    const { rerender } = render(<TestComponent userId="user-6" />);
    await act(async () => {});
    expect(fetch).not.toHaveBeenCalled();
    mockLiveFlag = { enabled: true, variant: 'guided_review', experiment: { inExperiment: true } };
    rerender(<TestComponent userId="user-6" />);
    await act(async () => {});
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.variant).toBe('guided_review');
  });
});

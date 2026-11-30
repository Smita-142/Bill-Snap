import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import ExperimentInsights from './ExperimentInsights';

describe('ExperimentInsights Component', () => {
  const mockAnalyticsData = {
    experiment_name: 'Bill Privacy Flow A/B Test',
    feature_flag: 'bill_privacy_flow',
    status: 'running',
    hypothesis:
      'Introducing a guided bill review experience will improve the percentage of users who successfully save bills compared with the existing review experience.',
    primary_metric: 'Bill Saved Successfully',
    metric_event: 'bill_saved_successfully',
    control_variation: 'control',
    treatment_variation: 'guided_review',
    data_source: 'Bill Snap Backend Analytics (Verified Events)',
    total_enrolled_users: 12,
    total_exposures: 12,
    total_conversions: 6,
    last_updated: '2026-11-30T12:00:00Z',
    variations: {
      control: {
        variant: 'control',
        name: 'Control (Existing Review)',
        description: 'Standard single-page bill review form.',
        traffic_allocation_pct: 50.0,
        enrolled_users: 6,
        exposures: 6,
        conversions: 2,
        conversion_rate: 0.3333,
        conversion_rate_pct: 33.33,
      },
      guided_review: {
        variant: 'guided_review',
        name: 'Guided Review (Treatment)',
        description: 'Step-by-step guided review highlighting missing fields.',
        traffic_allocation_pct: 50.0,
        enrolled_users: 6,
        exposures: 6,
        conversions: 4,
        conversion_rate: 0.6667,
        conversion_rate_pct: 66.67,
      },
    },
    comparison: {
      conversion_lift_pct: 100.04,
      absolute_difference_pct: 33.34,
      p_value: 0.2482,
      z_score: 1.155,
      statistical_significance_pct: 75.2,
      confidence_interval_95: [-17.2, 83.8],
      is_significant: false,
      sample_size_sufficient: false,
      winner: null,
      status_message: 'Collecting data: Sample size is still small. Continuing experiment to reach significance.',
    },
    time_series: [
      {
        date: '2026-11-30',
        control_exposures: 6,
        guided_review_exposures: 6,
        control_conversions: 2,
        guided_review_conversions: 4,
      },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders loading state initially', () => {
    global.fetch = jest.fn(() => new Promise(() => {})); // Never resolves
    render(<ExperimentInsights />);
    expect(
      screen.getByText(/Loading real Flagsmith experiment analytics/i)
    ).toBeInTheDocument();
  });

  test('renders error state on API failure', async () => {
    global.fetch = jest.fn(() =>
      Promise.reject(new Error('Network error connecting to API'))
    );
    render(<ExperimentInsights />);

    expect(
      await screen.findByText(/Unable to load experiment analytics/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  test('renders complete experiment overview, variations, and metrics', async () => {
    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () => mockAnalyticsData,
      })
    );

    render(<ExperimentInsights />);

    // Check Experiment overview
    expect(
      await screen.findByRole('heading', { name: /Bill Privacy Flow A\/B Test/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/RUNNING/i)).toBeInTheDocument();
    expect(
      screen.getByText(
        /"Introducing a guided bill review experience will improve the percentage of users who successfully save bills compared with the existing review experience."/i
      )
    ).toBeInTheDocument();

    // Check Side-by-side variations
    expect(screen.getAllByText(/Existing Review Experience/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Guided Bill Review Experience/i).length).toBeGreaterThan(0);
    expect(screen.getByText('33.3%')).toBeInTheDocument();
    expect(screen.getByText('66.7%')).toBeInTheDocument();

    // Check KPI bar
    expect(screen.getAllByText('12').length).toBeGreaterThan(0); // total enrolled or exposures
    expect(screen.getAllByText('6').length).toBeGreaterThan(0); // total conversions
    expect(screen.getByText('+100.04%')).toBeInTheDocument(); // lift

    // Check Statistical status
    expect(screen.getByText(/Sample Size Collecting/i)).toBeInTheDocument();

    // Check Data source
    expect(
      screen.getByText(/Bill Snap Backend Analytics \(Verified Events\)/i)
    ).toBeInTheDocument();
  });

  test('renders empty data state without errors or fake numbers', async () => {
    const emptyData = {
      ...mockAnalyticsData,
      total_enrolled_users: 0,
      total_exposures: 0,
      total_conversions: 0,
      variations: {
        control: {
          ...mockAnalyticsData.variations.control,
          enrolled_users: 0,
          exposures: 0,
          conversions: 0,
          conversion_rate: 0,
          conversion_rate_pct: 0,
        },
        guided_review: {
          ...mockAnalyticsData.variations.guided_review,
          enrolled_users: 0,
          exposures: 0,
          conversions: 0,
          conversion_rate: 0,
          conversion_rate_pct: 0,
        },
      },
      comparison: {
        ...mockAnalyticsData.comparison,
        conversion_lift_pct: null,
        absolute_difference_pct: 0.0,
        p_value: null,
        z_score: null,
        statistical_significance_pct: null,
        confidence_interval_95: null,
        winner: null,
        status_message: 'Insufficient data: Variations need at least one recorded exposure.',
      },
      time_series: [],
    };

    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () => emptyData,
      })
    );

    render(<ExperimentInsights />);

    expect(await screen.findAllByText('0.0%')).toHaveLength(2); // Control & Guided
    expect(screen.getByText(/Collecting data/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Insufficient data: Variations need at least one recorded exposure/i)
    ).toBeInTheDocument();
  });
});

import React, { useEffect, useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import {
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Database,
  ExternalLink,
  Flame,
  HelpCircle,
  Info,
  Layers,
  RefreshCw,
  Scale,
  Sparkles,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Cell,
} from 'recharts';
import './ExperimentInsights.css';

const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000';

export default function ExperimentInsights() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const fetchAnalytics = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const response = await fetch(`${API_BASE_URL}/api/experiments/analytics`);
      if (!response.ok) {
        throw new Error(`Failed to load experiment analytics (Status ${response.status})`);
      }
      const json = await response.json();
      setData(json);
    } catch (err) {
      console.error('Error loading experiment analytics:', err);
      setError(err.message || 'Could not connect to the backend analytics API.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  const control = data?.variations?.control;
  const guided = data?.variations?.guided_review;
  const comp = data?.comparison;

  const chartComparisonData = [
    {
      name: 'Control',
      fullName: 'Control (Standard Review)',
      conversionRate: control?.conversion_rate_pct ?? 0,
      exposures: control?.exposures ?? 0,
      conversions: control?.conversions ?? 0,
      color: '#6366f1',
    },
    {
      name: 'Guided Review',
      fullName: 'Guided Review (Treatment)',
      conversionRate: guided?.conversion_rate_pct ?? 0,
      exposures: guided?.exposures ?? 0,
      conversions: guided?.conversions ?? 0,
      color: '#a855f7',
    },
  ];

  return (
    <div className="page exp-insights-page">
      {/* Top Header */}
      <div className="exp-header-row">
        <div>
          <div className="exp-eyebrow">
            <span className="exp-badge-pulse" />
            LIVE EXPERIMENT INSIGHTS
          </div>
          <h1 className="exp-title">
            Flagsmith A/B Experiment Dashboard
          </h1>
          <p className="exp-subtitle">
            Real-time analytics and conversion performance for the <strong>bill_privacy_flow</strong> experiment.
          </p>
        </div>
        <div className="exp-header-actions">
          <button
            className="exp-btn exp-btn-secondary"
            onClick={() => fetchAnalytics(true)}
            disabled={loading || refreshing}
            title="Refresh analytics data"
          >
            <RefreshCw size={15} className={refreshing ? 'exp-spin' : ''} />
            <span>{refreshing ? 'Refreshing…' : 'Refresh Data'}</span>
          </button>
        </div>
      </div>

      {/* Loading & Error States */}
      {loading && !data && (
        <div className="exp-loading-card">
          <RefreshCw size={28} className="exp-spin" />
          <p>Loading real Flagsmith experiment analytics from Bill Snap backend…</p>
        </div>
      )}

      {error && !data && (
        <div className="exp-error-card">
          <Info size={24} />
          <div>
            <h3>Unable to load experiment analytics</h3>
            <p>{error}</p>
            <p className="exp-subnote">Ensure the FastAPI backend is running at {API_BASE_URL}.</p>
          </div>
          <button className="exp-btn exp-btn-primary" onClick={() => fetchAnalytics()}>
            Retry
          </button>
        </div>
      )}

      {data && (
        <div className="exp-content-grid">
          {/* SECTION A: Experiment Overview */}
          <section className="exp-card exp-overview-card">
            <div className="exp-card-header">
              <div className="exp-icon-pill">
                <Sparkles size={16} />
              </div>
              <div className="exp-card-titles">
                <h2>{data.experiment_name}</h2>
                <div className="exp-meta-tags">
                  <span className="exp-tag exp-tag-running">
                    <span className="exp-tag-dot" />
                    {data.status.toUpperCase()}
                  </span>
                  <span className="exp-tag">
                    Feature Flag: <code>{data.feature_flag}</code>
                  </span>
                  <span className="exp-tag">
                    Primary Metric: <strong>{data.primary_metric}</strong>
                  </span>
                </div>
              </div>
            </div>
            <div className="exp-hypothesis-box">
              <span className="exp-box-label">HYPOTHESIS</span>
              <p>"{data.hypothesis}"</p>
            </div>
          </section>

          {/* Quick Metrics KPI Bar */}
          <div className="exp-kpi-grid">
            <div className="exp-kpi-card">
              <div className="exp-kpi-head">
                <span>Total Enrolled Users</span>
                <Users size={16} className="exp-kpi-icon" />
              </div>
              <div className="exp-kpi-value">{data.total_enrolled_users}</div>
              <div className="exp-kpi-foot">Assigned via persistent identity</div>
            </div>

            <div className="exp-kpi-card">
              <div className="exp-kpi-head">
                <span>Verified Exposures</span>
                <Layers size={16} className="exp-kpi-icon" />
              </div>
              <div className="exp-kpi-value">{data.total_exposures}</div>
              <div className="exp-kpi-foot">
                Control: {control?.exposures ?? 0} · Guided: {guided?.exposures ?? 0}
              </div>
            </div>

            <div className="exp-kpi-card">
              <div className="exp-kpi-head">
                <span>Successful Bill Saves</span>
                <CheckCircle2 size={16} className="exp-kpi-icon" />
              </div>
              <div className="exp-kpi-value">{data.total_conversions}</div>
              <div className="exp-kpi-foot">Primary metric conversions</div>
            </div>

            <div className="exp-kpi-card">
              <div className="exp-kpi-head">
                <span>Conversion Lift</span>
                <TrendingUp size={16} className="exp-kpi-icon" />
              </div>
              <div className="exp-kpi-value">
                {comp?.conversion_lift_pct !== null && comp?.conversion_lift_pct !== undefined ? (
                  <span className={comp.conversion_lift_pct >= 0 ? 'text-lift-pos' : 'text-lift-neg'}>
                    {comp.conversion_lift_pct > 0 ? `+${comp.conversion_lift_pct}%` : `${comp.conversion_lift_pct}%`}
                  </span>
                ) : (
                  <span className="text-muted">Collecting data</span>
                )}
              </div>
              <div className="exp-kpi-foot">
                {comp?.absolute_difference_pct !== null ? `${comp.absolute_difference_pct > 0 ? `+${comp.absolute_difference_pct}%` : `${comp.absolute_difference_pct}%`} abs. difference` : 'Pending exposures'}
              </div>
            </div>
          </div>

          {/* SECTION B: Side-by-Side Variations Comparison (Toggle Wars Inspired) */}
          <div className="exp-variations-section">
            <div className="exp-section-title-row">
              <div>
                <h2>Variation Breakdown & Traffic Allocation</h2>
                <p>Comparing baseline Control against Guided Review experience</p>
              </div>
              <span className="exp-tag exp-tag-split">50% / 50% Planned Traffic Split</span>
            </div>

            <div className="exp-variations-grid">
              {/* Control Variation Card */}
              <motion.div
                className="exp-variant-card exp-card-control"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3 }}
              >
                <div className="exp-variant-header">
                  <div className="exp-variant-pill exp-pill-control">CONTROL</div>
                  <h3>Existing Review Experience</h3>
                  <p>{control?.description || 'Standard bill review form.'}</p>
                </div>

                <div className="exp-variant-metrics">
                  <div className="exp-metric-row">
                    <span>Traffic Allocation</span>
                    <strong>{control?.traffic_allocation_pct ?? 50}%</strong>
                  </div>
                  <div className="exp-metric-row">
                    <span>Enrolled Users</span>
                    <strong>{control?.enrolled_users ?? 0}</strong>
                  </div>
                  <div className="exp-metric-row">
                    <span>Actual Exposures</span>
                    <strong className="text-highlight">{control?.exposures ?? 0}</strong>
                  </div>
                  <div className="exp-metric-row">
                    <span>Successful Bill Saves</span>
                    <strong>{control?.conversions ?? 0}</strong>
                  </div>
                </div>

                <div className="exp-conversion-rate-box">
                  <div className="exp-cr-label">CONVERSION RATE</div>
                  <div className="exp-cr-value">
                    {control?.conversion_rate_pct !== undefined ? `${control.conversion_rate_pct.toFixed(1)}%` : '0.0%'}
                  </div>
                  <div className="exp-cr-progress-bg">
                    <div
                      className="exp-cr-progress-bar exp-progress-control"
                      style={{ width: `${Math.min(control?.conversion_rate_pct || 0, 100)}%` }}
                    />
                  </div>
                </div>
              </motion.div>

              {/* Guided Review Treatment Card */}
              <motion.div
                className="exp-variant-card exp-card-treatment"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.1 }}
              >
                <div className="exp-variant-header">
                  <div className="exp-variant-pill exp-pill-treatment">TREATMENT (GUIDED REVIEW)</div>
                  <h3>Guided Bill Review Experience</h3>
                  <p>{guided?.description || 'Step-by-step review highlighting missing fields.'}</p>
                </div>

                <div className="exp-variant-metrics">
                  <div className="exp-metric-row">
                    <span>Traffic Allocation</span>
                    <strong>{guided?.traffic_allocation_pct ?? 50}%</strong>
                  </div>
                  <div className="exp-metric-row">
                    <span>Enrolled Users</span>
                    <strong>{guided?.enrolled_users ?? 0}</strong>
                  </div>
                  <div className="exp-metric-row">
                    <span>Actual Exposures</span>
                    <strong className="text-highlight">{guided?.exposures ?? 0}</strong>
                  </div>
                  <div className="exp-metric-row">
                    <span>Successful Bill Saves</span>
                    <strong>{guided?.conversions ?? 0}</strong>
                  </div>
                </div>

                <div className="exp-conversion-rate-box">
                  <div className="exp-cr-label">CONVERSION RATE</div>
                  <div className="exp-cr-value">
                    {guided?.conversion_rate_pct !== undefined ? `${guided.conversion_rate_pct.toFixed(1)}%` : '0.0%'}
                  </div>
                  <div className="exp-cr-progress-bg">
                    <div
                      className="exp-cr-progress-bar exp-progress-treatment"
                      style={{ width: `${Math.min(guided?.conversion_rate_pct || 0, 100)}%` }}
                    />
                  </div>
                </div>
              </motion.div>
            </div>
          </div>

          {/* SECTION C & D: Visual Comparison & Statistical Significance */}
          <div className="exp-analytics-split-grid">
            {/* Visual Conversion Rate Comparison Bar Chart */}
            <div className="exp-card exp-chart-card">
              <div className="exp-card-header-simple">
                <BarChart3 size={18} />
                <h3>Conversion Rate Comparison (%)</h3>
              </div>
              <div className="exp-chart-container">
                <ResponsiveContainer width="100%" height={230}>
                  <BarChart data={chartComparisonData} layout="vertical" margin={{ top: 15, right: 30, left: 20, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" horizontal={false} />
                    <XAxis type="number" domain={[0, 100]} tick={{ fill: '#8892b0', fontSize: 11 }} unit="%" />
                    <YAxis dataKey="name" type="category" tick={{ fill: '#c5c9d6', fontSize: 12 }} width={100} />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const item = payload[0].payload;
                          return (
                            <div className="exp-chart-tooltip">
                              <strong>{item.fullName}</strong>
                              <p>Conversion Rate: {item.conversionRate.toFixed(2)}%</p>
                              <p>Conversions: {item.conversions} / {item.exposures} exposures</p>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Bar dataKey="conversionRate" radius={[0, 4, 4, 0]} barSize={26}>
                      {chartComparisonData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="exp-chart-legend">
                <span><i style={{ background: '#6366f1' }} /> Control</span>
                <span><i style={{ background: '#a855f7' }} /> Guided Review</span>
              </div>
            </div>

            {/* SECTION D: Experiment Outcome & Statistical Confidence */}
            <div className="exp-card exp-outcome-card">
              <div className="exp-card-header-simple">
                <Scale size={18} />
                <h3>Statistical Significance & Outcome</h3>
              </div>

              <div className="exp-outcome-body">
                {comp?.is_significant && comp?.winner ? (
                  <div className="exp-winner-banner">
                    <Flame size={20} className="exp-winner-icon" />
                    <div>
                      <strong>Leading Variation: {comp.winner === 'guided_review' ? 'Guided Review (Treatment)' : 'Control'}</strong>
                      <p>Statistical confidence threshold (>95%) achieved with verified data.</p>
                    </div>
                  </div>
                ) : (
                  <div className="exp-status-banner">
                    <Info size={18} />
                    <div>
                      <strong>{comp?.sample_size_sufficient ? 'Evaluating Statistical Result' : 'Sample Size Collecting'}</strong>
                      <p>{comp?.status_message || 'More user sessions needed before declaring statistical confidence.'}</p>
                    </div>
                  </div>
                )}

                <div className="exp-stats-table">
                  <div className="exp-stat-cell">
                    <span className="exp-stat-label">Two-Proportion Z-Score</span>
                    <span className="exp-stat-val">
                      {comp?.z_score !== null && comp?.z_score !== undefined ? comp.z_score : 'N/A'}
                    </span>
                  </div>
                  <div className="exp-stat-cell">
                    <span className="exp-stat-label">p-value</span>
                    <span className="exp-stat-val">
                      {comp?.p_value !== null && comp?.p_value !== undefined ? comp.p_value : 'N/A'}
                    </span>
                  </div>
                  <div className="exp-stat-cell">
                    <span className="exp-stat-label">Confidence Level</span>
                    <span className="exp-stat-val">
                      {comp?.statistical_significance_pct !== null && comp?.statistical_significance_pct !== undefined
                        ? `${comp.statistical_significance_pct}%`
                        : 'Insufficient data'}
                    </span>
                  </div>
                  <div className="exp-stat-cell">
                    <span className="exp-stat-label">95% Confidence Interval</span>
                    <span className="exp-stat-val">
                      {comp?.confidence_interval_95
                        ? `[${comp.confidence_interval_95[0]}%, ${comp.confidence_interval_95[1]}%]`
                        : 'N/A'}
                    </span>
                  </div>
                </div>

                <div className="exp-method-footnote">
                  <HelpCircle size={13} />
                  <span>
                    Statistical evaluation uses a standard two-proportion z-test with significance threshold &alpha; = 0.05.
                    Confidence is only asserted when sample size thresholds (n &ge; 20 per variation, min 5 conversions) are satisfied.
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* SECTION E: Data Integrity & Collection Audit */}
          <section className="exp-card exp-audit-card">
            <div className="exp-card-header-simple">
              <Database size={17} />
              <h3>Data Source & Integrity Audit</h3>
            </div>
            <div className="exp-audit-grid">
              <div className="exp-audit-item">
                <span className="exp-audit-label">Data Pipeline</span>
                <span className="exp-audit-val">{data.data_source}</span>
              </div>
              <div className="exp-audit-item">
                <span className="exp-audit-label">Exposure Tracking Event</span>
                <span className="exp-audit-val"><code>$flag_exposure</code></span>
              </div>
              <div className="exp-audit-item">
                <span className="exp-audit-label">Conversion Metric Event</span>
                <span className="exp-audit-val"><code>{data.metric_event}</code></span>
              </div>
              <div className="exp-audit-item">
                <span className="exp-audit-label">Last Aggregation</span>
                <span className="exp-audit-val">
                  {new Date(data.last_updated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </div>
            </div>

            <div className="exp-audit-notes">
              <p>
                <strong>Privacy & Integrity Policy:</strong> Events are securely deduplicated per identity to prevent repeated clicks or re-scans from skewing experiment statistics. No bill images, merchant names, or financial amounts are stored or transmitted for experiment analytics.
              </p>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

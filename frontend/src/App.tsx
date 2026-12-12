
import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import "./App.css";

const API_BASE = import.meta.env.DEV
  ? "http://localhost:3000"
  : "";

const API = `${API_BASE}/api/contracts`;
const AUTH_API = `${API_BASE}/api/auth`;

type Contract = {
  id: string;
  vendor_name: string;
  contract_name: string;
  contract_value: number;
  currency: string;
  billing_frequency: string;
  start_date: string | null;
  renewal_date: string;
  notice_period_days: number;
  cancellation_deadline: string;
  auto_renew: boolean;
  status: string;
  owner_email: string | null;
  notes: string | null;
};

const emptyForm = {
  vendor_name: "",
  contract_name: "",
  contract_value: "0",
  currency: "INR",
  billing_frequency: "Yearly",
  start_date: "",
  renewal_date: "",
  notice_period_days: "30",
  auto_renew: true,
  owner_email: "",
  notes: ""
};

function formatDate(date: string) {
  if (!date) return "—";

  return new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

function daysUntil(date: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const target = new Date(`${date}T00:00:00`);

  return Math.ceil(
    (target.getTime() - today.getTime()) / 86400000
  );
}

function App() {
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const [authenticated, setAuthenticated] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  async function loadContracts() {
    try {
      setError("");

      const response = await fetch(API, {
        credentials: "include"
      });

      if (response.status === 401) {
        setAuthenticated(false);
        setContracts([]);
        return;
      }

      if (!response.ok) {
        throw new Error("Could not load contracts");
      }

      const data = await response.json();
      setContracts(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong"
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    async function checkSession() {
      try {
        const response = await fetch(`${AUTH_API}/session`, {
          credentials: "include"
        });

        if (response.ok) {
          const data = await response.json();

          if (data.authenticated) {
            setAuthenticated(true);
            await loadContracts();
          } else {
            setAuthenticated(false);
            setLoading(false);
          }
        } else {
          setAuthenticated(false);
          setLoading(false);
        }
      } catch {
        setAuthenticated(false);
        setLoading(false);
        setError("Could not connect to the server.");
      } finally {
        setCheckingAuth(false);
      }
    }

    checkSession();
  }, []);

  async function handleLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    setLoginError("");
    setLoggingIn(true);

    try {
      const response = await fetch(`${AUTH_API}/login`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ password })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Invalid password");
      }

      setAuthenticated(true);
      setPassword("");
      setLoading(true);

      await loadContracts();
    } catch (err) {
      setLoginError(
        err instanceof Error
          ? err.message
          : "Login failed. Please try again."
      );
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    try {
      await fetch(`${AUTH_API}/logout`, {
        method: "POST",
        credentials: "include"
      });
    } catch {
      // Clear the local session state even if the request fails.
    }

    setAuthenticated(false);
    setContracts([]);
    setPassword("");
    setShowForm(false);
    setEditingId(null);
    setError("");
    setLoading(false);
  }

  const activeContracts = contracts.filter(
    c => c.status === "active"
  );

  const upcoming = activeContracts.filter(c => {
    const days = daysUntil(c.cancellation_deadline);
    return days >= 0 && days <= 90;
  });

  const attention = activeContracts.filter(c => {
    const days = daysUntil(c.cancellation_deadline);
    return c.auto_renew && days <= 30;
  });

  const totalExposure = upcoming.reduce(
    (sum, c) => sum + Number(c.contract_value || 0),
    0
  );

  const filteredContracts = useMemo(() => {
    return contracts.filter(c => {
      const matchesSearch =
        c.vendor_name.toLowerCase().includes(search.toLowerCase()) ||
        c.contract_name.toLowerCase().includes(search.toLowerCase());

      const days = daysUntil(c.cancellation_deadline);

      const matchesFilter =
        filter === "all" ||
        (filter === "upcoming" && days >= 0 && days <= 90) ||
        (filter === "attention" && c.auto_renew && days <= 30) ||
        c.status === filter;

      return matchesSearch && matchesFilter;
    });
  }, [contracts, search, filter]);

  function openNewForm() {
    setEditingId(null);
    setForm(emptyForm);
    setShowForm(true);
  }

  function openEditForm(contract: Contract) {
    setEditingId(contract.id);

    setForm({
      vendor_name: contract.vendor_name,
      contract_name: contract.contract_name,
      contract_value: String(contract.contract_value),
      currency: contract.currency || "INR",
      billing_frequency: contract.billing_frequency || "Yearly",
      start_date: contract.start_date || "",
      renewal_date: contract.renewal_date,
      notice_period_days: String(contract.notice_period_days),
      auto_renew: contract.auto_renew,
      owner_email: contract.owner_email || "",
      notes: contract.notes || ""
    });

    setShowForm(true);
  }

  async function saveContract(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    setSaving(true);
    setError("");

    const payload = {
      ...form,
      contract_value: Number(form.contract_value),
      notice_period_days: Number(form.notice_period_days),
      start_date: form.start_date || null
    };

    try {
      const response = await fetch(
        editingId ? `${API}/${editingId}` : API,
        {
          method: editingId ? "PUT" : "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify(payload)
        }
      );

      const result = await response.json();

      if (response.status === 401) {
        setAuthenticated(false);
        throw new Error("Your session expired. Please log in again.");
      }

      if (!response.ok) {
        throw new Error(result.error || "Could not save contract");
      }

      setShowForm(false);
      setForm(emptyForm);
      setEditingId(null);

      await loadContracts();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Save failed"
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteContract(id: string) {
    if (!window.confirm("Are you sure you want to delete this contract?")) {
      return;
    }

    try {
      const response = await fetch(`${API}/${id}`, {
        method: "DELETE",
        credentials: "include"
      });

      if (response.status === 401) {
        setAuthenticated(false);
        throw new Error("Your session expired. Please log in again.");
      }

      if (!response.ok) {
        throw new Error("Could not delete contract");
      }

      await loadContracts();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Delete failed"
      );
    }
  }

  function statusLabel(contract: Contract) {
    if (contract.status !== "active") {
      return contract.status;
    }

    const days = daysUntil(contract.cancellation_deadline);

    if (days < 0) return "Deadline passed";
    if (days <= 30 && contract.auto_renew) return "Needs attention";
    if (days <= 90) return "Upcoming";

    return "On track";
  }

  function statusClass(contract: Contract) {
    const label = statusLabel(contract);

    if (
      label === "Needs attention" ||
      label === "Deadline passed"
    ) {
      return "status danger";
    }

    if (label === "Upcoming") return "status warning";
    if (label === "On track") return "status success";

    return "status neutral";
  }

  if (checkingAuth) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="login-brand">R</div>
          <h1>RenewFlow</h1>
          <p>Checking your session...</p>
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="login-screen">
        <form className="login-card" onSubmit={handleLogin}>
          <div className="login-brand">R</div>

          <h1>Welcome to RenewFlow</h1>

          <p>
            Sign in to manage your vendor contracts and
            stay ahead of renewal notice deadlines.
          </p>

          <label htmlFor="login-password">
            Workspace password
          </label>

          <input
            id="login-password"
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            placeholder="Enter your password"
            required
            autoComplete="current-password"
          />

          {loginError && (
            <div className="error-banner">
              {loginError}
            </div>
          )}

          <button
            type="submit"
            className="primary-button"
            disabled={loggingIn}
          >
            {loggingIn ? "Signing in..." : "Sign in"}
          </button>

          <small>Secure workspace access</small>
        </form>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">R</div>
          <span>renewflow</span>
        </div>

        <div className="workspace-label">WORKSPACE</div>

        <nav>
          <a className="nav-link active" href="#dashboard">
            <span>▦</span> Overview
          </a>

          <a className="nav-link" href="#contracts">
            <span>▤</span> All contracts
          </a>

          <a className="nav-link" href="#renewals">
            <span>◷</span> Renewal calendar
          </a>
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <div className="note-icon">✦</div>
            <strong>Stay ahead of renewals</strong>
            <p>
              Track notice windows before they become
              missed opportunities.
            </p>
          </div>

          <div className="profile">
            <div className="avatar">RF</div>
            <div>
              <strong>Workspace admin</strong>
              <small>Administrator</small>
            </div>
          </div>
        </div>
      </aside>

      <main className="main-content" id="dashboard">
        <header className="topbar">
          <div>
            <span className="breadcrumb">
              Workspace / Overview
            </span>
          </div>

          <div className="topbar-right">
            <span className="live-indicator">
              ● Live database
            </span>

            <button
              className="primary-button"
              onClick={openNewForm}
            >
              + Add contract
            </button>

            <button
              className="outline-button"
              onClick={handleLogout}
            >
              Log out
            </button>
          </div>
        </header>

        <section className="page-heading">
          <div>
            <span className="eyebrow">
              CONTRACT INTELLIGENCE
            </span>

            <h1>Good afternoon.</h1>

            <p>
              Here's what's happening with your vendor contracts.
            </p>
          </div>

          <div className="date-chip">
            ◷ &nbsp; Renewal overview
          </div>
        </section>

        {error && (
          <div className="error-banner">
            {error}
          </div>
        )}

        <section className="stats-grid">
          <div className="stat-card">
            <div className="stat-top">
              <span>Total active contracts</span>
              <span className="stat-icon blue">▤</span>
            </div>

            <strong>{activeContracts.length}</strong>

            <small>Currently being tracked</small>
          </div>

          <div className="stat-card">
            <div className="stat-top">
              <span>Upcoming deadlines</span>
              <span className="stat-icon purple">◷</span>
            </div>

            <strong>{upcoming.length}</strong>

            <small>Within the next 90 days</small>
          </div>

          <div className="stat-card">
            <div className="stat-top">
              <span>Needs attention</span>
              <span className="stat-icon orange">!</span>
            </div>

            <strong>{attention.length}</strong>

            <small>
              Auto-renewing, deadline near or passed
            </small>
          </div>

          <div className="stat-card">
            <div className="stat-top">
              <span>Upcoming spend</span>
              <span className="stat-icon green">₹</span>
            </div>

            <strong>
              ₹{totalExposure.toLocaleString("en-IN", {
                maximumFractionDigits: 0
              })}
            </strong>

            <small>
              Value of contracts with deadlines in 90 days
            </small>
          </div>
        </section>

        <section className="content-card" id="renewals">
          <div className="section-heading">
            <div>
              <h2>Upcoming notice deadlines</h2>
              <p>
                Don't miss the window to cancel or renegotiate.
              </p>
            </div>

            <span className="subtle-count">
              {upcoming.length} contracts
            </span>
          </div>

          {loading ? (
            <div className="empty-state">
              Loading your contracts...
            </div>
          ) : upcoming.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">◷</div>

              <strong>No upcoming deadlines</strong>

              <p>
                Add a contract to start tracking renewal
                notice windows.
              </p>

              <button
                className="outline-button"
                onClick={openNewForm}
              >
                Add your first contract
              </button>
            </div>
          ) : (
            <div className="deadline-list">
              {upcoming
                .sort((a, b) =>
                  a.cancellation_deadline.localeCompare(
                    b.cancellation_deadline
                  )
                )
                .slice(0, 5)
                .map(contract => {
                  const days = daysUntil(
                    contract.cancellation_deadline
                  );

                  return (
                    <div
                      className="deadline-row"
                      key={contract.id}
                    >
                      <div className="vendor-avatar">
                        {contract.vendor_name
                          .slice(0, 1)
                          .toUpperCase()}
                      </div>

                      <div className="deadline-info">
                        <strong>{contract.vendor_name}</strong>
                        <small>{contract.contract_name}</small>
                      </div>

                      <div className="deadline-date">
                        <strong>
                          {formatDate(
                            contract.cancellation_deadline
                          )}
                        </strong>

                        <small>
                          Cancellation notice deadline
                        </small>
                      </div>

                      <span
                        className={
                          days <= 30
                            ? "days-pill urgent"
                            : "days-pill"
                        }
                      >
                        {days === 0
                          ? "Today"
                          : `${days} days left`}
                      </span>
                    </div>
                  );
                })}
            </div>
          )}
        </section>

        <section
          className="content-card contracts-section"
          id="contracts"
        >
          <div className="section-heading">
            <div>
              <h2>All contracts</h2>
              <p>
                Manage your vendors, terms and renewal dates.
              </p>
            </div>

            <button
              className="primary-button"
              onClick={openNewForm}
            >
              + New contract
            </button>
          </div>

          <div className="table-toolbar">
            <div className="search-box">
              <span>⌕</span>

              <input
                placeholder="Search vendors or contracts..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>

            <select
              value={filter}
              onChange={e => setFilter(e.target.value)}
            >
              <option value="all">All contracts</option>
              <option value="upcoming">Upcoming deadlines</option>
              <option value="attention">Needs attention</option>
              <option value="active">Active</option>
              <option value="cancelled">Cancelled</option>
              <option value="expired">Expired</option>
            </select>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>VENDOR</th>
                  <th>CONTRACT</th>
                  <th>VALUE</th>
                  <th>RENEWAL DATE</th>
                  <th>NOTICE DEADLINE</th>
                  <th>STATUS</th>
                  <th>ACTIONS</th>
                </tr>
              </thead>

              <tbody>
                {filteredContracts.map(contract => (
                  <tr key={contract.id}>
                    <td>
                      <div className="vendor-cell">
                        <div className="vendor-avatar small">
                          {contract.vendor_name
                            .slice(0, 1)
                            .toUpperCase()}
                        </div>

                        <strong>{contract.vendor_name}</strong>
                      </div>
                    </td>

                    <td>{contract.contract_name}</td>

                    <td>
                      {contract.currency === "INR"
                        ? "₹"
                        : contract.currency + " "}

                      {Number(
                        contract.contract_value
                      ).toLocaleString("en-IN")}
                    </td>

                    <td>
                      {formatDate(contract.renewal_date)}
                    </td>

                    <td>
                      {formatDate(
                        contract.cancellation_deadline
                      )}
                    </td>

                    <td>
                      <span className={statusClass(contract)}>
                        {statusLabel(contract)}
                      </span>
                    </td>

                    <td>
                      <div className="action-buttons">
                        <button
                          className="icon-button"
                          title="Edit"
                          onClick={() => openEditForm(contract)}
                        >
                          ✎
                        </button>

                        <button
                          className="icon-button delete"
                          title="Delete"
                          onClick={() =>
                            deleteContract(contract.id)
                          }
                        >
                          ×
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}

                {!loading && filteredContracts.length === 0 && (
                  <tr>
                    <td colSpan={7} className="table-empty">
                      No contracts found. Add your first
                      contract to get started.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="table-footer">
            Showing {filteredContracts.length} of{" "}
            {contracts.length} contracts
          </div>
        </section>

        <footer className="footer">
          RenewFlow · Never miss a notice window.
        </footer>
      </main>

      {showForm && (
        <div
          className="modal-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget) {
              setShowForm(false);
            }
          }}
        >
          <div className="modal">
            <div className="modal-heading">
              <div>
                <span className="eyebrow">
                  CONTRACT MANAGEMENT
                </span>

                <h2>
                  {editingId
                    ? "Edit contract"
                    : "Add a new contract"}
                </h2>

                <p>
                  Enter the details to track its cancellation
                  deadline.
                </p>
              </div>

              <button
                className="close-button"
                onClick={() => setShowForm(false)}
              >
                ×
              </button>
            </div>

            <form onSubmit={saveContract}>
              <div className="form-grid">
                <label>
                  Vendor name *
                  <input
                    required
                    value={form.vendor_name}
                    onChange={e =>
                      setForm({
                        ...form,
                        vendor_name: e.target.value
                      })
                    }
                    placeholder="e.g. Amazon Web Services"
                  />
                </label>

                <label>
                  Contract name *
                  <input
                    required
                    value={form.contract_name}
                    onChange={e =>
                      setForm({
                        ...form,
                        contract_name: e.target.value
                      })
                    }
                    placeholder="e.g. Cloud infrastructure"
                  />
                </label>

                <label>
                  Contract value
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.contract_value}
                    onChange={e =>
                      setForm({
                        ...form,
                        contract_value: e.target.value
                      })
                    }
                  />
                </label>

                <label>
                  Currency
                  <select
                    value={form.currency}
                    onChange={e =>
                      setForm({
                        ...form,
                        currency: e.target.value
                      })
                    }
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                  </select>
                </label>

                <label>
                  Billing frequency
                  <select
                    value={form.billing_frequency}
                    onChange={e =>
                      setForm({
                        ...form,
                        billing_frequency: e.target.value
                      })
                    }
                  >
                    <option>Yearly</option>
                    <option>Monthly</option>
                    <option>Quarterly</option>
                    <option>One-time</option>
                  </select>
                </label>

                <label>
                  Start date
                  <input
                    type="date"
                    value={form.start_date}
                    onChange={e =>
                      setForm({
                        ...form,
                        start_date: e.target.value
                      })
                    }
                  />
                </label>

                <label>
                  Renewal date *
                  <input
                    type="date"
                    required
                    value={form.renewal_date}
                    onChange={e =>
                      setForm({
                        ...form,
                        renewal_date: e.target.value
                      })
                    }
                  />
                </label>

                <label>
                  Notice period (days) *
                  <input
                    type="number"
                    min="0"
                    required
                    value={form.notice_period_days}
                    onChange={e =>
                      setForm({
                        ...form,
                        notice_period_days: e.target.value
                      })
                    }
                  />
                </label>

                <label className="full-width">
                  Owner email
                  <input
                    type="email"
                    value={form.owner_email}
                    onChange={e =>
                      setForm({
                        ...form,
                        owner_email: e.target.value
                      })
                    }
                    placeholder="owner@company.com"
                  />
                </label>

                <label className="checkbox-label full-width">
                  <input
                    type="checkbox"
                    checked={form.auto_renew}
                    onChange={e =>
                      setForm({
                        ...form,
                        auto_renew: e.target.checked
                      })
                    }
                  />

                  This contract automatically renews
                </label>

                <label className="full-width">
                  Notes
                  <textarea
                    rows={3}
                    value={form.notes}
                    onChange={e =>
                      setForm({
                        ...form,
                        notes: e.target.value
                      })
                    }
                    placeholder="Add important contract details..."
                  />
                </label>
              </div>

              {form.renewal_date && (
                <div className="deadline-preview">
                  <span>Calculated cancellation deadline</span>

                  <strong>
                    {formatDate(
                      (() => {
                        const date = new Date(
                          `${form.renewal_date}T00:00:00`
                        );

                        date.setDate(
                          date.getDate() -
                            Number(form.notice_period_days || 0)
                        );

                        return date.toISOString().slice(0, 10);
                      })()
                    )}
                  </strong>
                </div>
              )}

              <div className="modal-actions">
                <button
                  type="button"
                  className="outline-button"
                  onClick={() => setShowForm(false)}
                >
                  Cancel
                </button>

                <button
                  className="primary-button"
                  disabled={saving}
                >
                  {saving
                    ? "Saving..."
                    : editingId
                      ? "Save changes"
                      : "Create contract"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;

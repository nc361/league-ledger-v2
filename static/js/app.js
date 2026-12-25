(function () {
    const _origFetch = window.fetch.bind(window);
    window.fetch = function (input, init = {}) {
        const url = typeof input === "string" ? input : (input && input.url) || "";
        if (url.startsWith("/api/") && window.ECOSYSTEM_TOKEN) {
            const headers = new Headers(init.headers || (typeof input !== "string" && input.headers) || {});
            if (!headers.has("X-Ecosystem-Token")) {
                headers.set("X-Ecosystem-Token", window.ECOSYSTEM_TOKEN);
            }
            init = Object.assign({}, init, { headers });
        }
        return _origFetch(input, init);
    };
})();

let cachedPlayers = [];
let cachedTeams = [];
let cachedGames = [];
let appSettings = {
    outer_bg: "#1e2229",
    box_bg: "#2b303b",
    text_color: "#f4f6f8",
    units: "imperial",
    timezone: "America/Chicago",
    favorites_enabled: "1",
    favorites_mode: "combined"
};
let favoriteKeys = new Set();

function favKey(sport, entityType, entityId) {
    return `${sport.toLowerCase()}:${entityType}:${entityId}`;
}

function applyThemeFromSettings(s) {
    if (!s) return;
    document.documentElement.style.setProperty("--outer-bg", s.outer_bg || "#1e2229");
    document.documentElement.style.setProperty("--box-bg", s.box_bg || "#2b303b");
    document.documentElement.style.setProperty("--text-color", s.text_color || "#f4f6f8");
    const favBtn = document.getElementById("favorites-btn");
    if (favBtn) {
        if (s.favorites_enabled === "1") favBtn.classList.remove("hidden");
        else favBtn.classList.add("hidden");
    }
}

function hexToRgb(hex) {
    const clean = (hex || "#000000").replace("#", "");
    const num = parseInt(clean.length === 3 ? clean.split("").map(c => c + c).join("") : clean, 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function luminance([r, g, b]) {
    const a = [r, g, b].map(v => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
}

function contrastRatio(hex1, hex2) {
    const l1 = luminance(hexToRgb(hex1));
    const l2 = luminance(hexToRgb(hex2));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function formatHeight(raw) {
    if (!raw || raw === "-") return "-";
    if (appSettings.units !== "metric") return raw;
    const m = String(raw).match(/(\d+)\s*['-]\s*(\d+)/);
    if (!m) return raw;
    const cm = Math.round((parseInt(m[1], 10) * 12 + parseInt(m[2], 10)) * 2.54);
    return `${cm} cm`;
}

function formatWeight(raw) {
    if (!raw || raw === "-") return "-";
    if (appSettings.units !== "metric") return raw;
    const m = String(raw).match(/(\d+)/);
    if (!m) return raw;
    const kg = Math.round(parseInt(m[1], 10) * 0.453592);
    return `${kg} kg`;
}

function formatGameDateTime(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return isoStr;
    const tz = appSettings.timezone && appSettings.timezone !== "auto"
        ? appSettings.timezone
        : undefined;
    try {
        return new Intl.DateTimeFormat("en-US", {
            timeZone: tz,
            weekday: "short",
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short"
        }).format(d);
    } catch {
        return d.toLocaleString();
    }
}

function formatWeather(raw) {
    if (!raw || raw === "N/A" || appSettings.units !== "metric") return raw || "N/A";
    return String(raw)
        .replace(/(-?\d+)\s*°?F/gi, (_, f) => `${Math.round((parseInt(f, 10) - 32) * 5 / 9)}°C`)
        .replace(/(\d+)\s*mph/gi, (_, mph) => `${Math.round(parseInt(mph, 10) * 1.60934)} km/h`);
}

async function syncSettingsAndFavorites() {
    try {
        const [sRes, fRes] = await Promise.all([fetch("/api/settings"), fetch("/api/favorites")]);
        if (sRes.ok) {
            appSettings = { ...appSettings, ...(await sRes.json()) };
            applyThemeFromSettings(appSettings);
        }
        if (fRes.ok) {
            const favs = await fRes.json();
            favoriteKeys = new Set(favs.map(f => favKey(f.sport, f.entity_type, f.entity_id)));
        }
    } catch (err) {
        console.error("Failed loading settings/favorites", err);
    }
}

async function handleFavoriteToggle(btn) {
    const payload = {
        sport: btn.dataset.sport,
        entity_type: btn.dataset.entityType,
        entity_id: btn.dataset.entityId,
        display_name: btn.dataset.displayName,
        subtitle: btn.dataset.subtitle || ""
    };
    const res = await fetch("/api/favorites/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
        alert(data.detail || "Could not update favorite.");
        return;
    }
    const key = favKey(payload.sport, payload.entity_type, payload.entity_id);
    if (data.status === "added") {
        favoriteKeys.add(key);
        btn.classList.add("is-fav");
        btn.textContent = "★";
    } else {
        favoriteKeys.delete(key);
        btn.classList.remove("is-fav");
        btn.textContent = "☆";
    }
}

function openSettingsModal() {
    let backdrop = document.getElementById("settings-backdrop");
    if (!backdrop) {
        backdrop = document.createElement("div");
        backdrop.id = "settings-backdrop";
        backdrop.className = "modal-backdrop hidden";
        backdrop.innerHTML = `
            <div class="settings-modal" role="dialog" aria-modal="true" aria-label="League Ledger Vol. 2 Settings">
                <div class="settings-row">
                    <h2 style="font-size:1.35rem;">Settings & Accessibility</h2>
                    <button type="button" id="close-settings-btn" class="neutral-btn mini-btn">Close</button>
                </div>

                <div class="settings-section">
                    <strong>Color Scheme & Live Contrast Check</strong>
                    <div class="preset-grid">
                        <button type="button" class="neutral-btn mini-btn theme-preset" data-outer="#1e2229" data-box="#2b303b" data-text="#f4f6f8">Default Slate</button>
                        <button type="button" class="neutral-btn mini-btn theme-preset" data-outer="#090b0e" data-box="#151921" data-text="#f8fafc">Midnight OLED</button>
                        <button type="button" class="neutral-btn mini-btn theme-preset" data-outer="#e5e7eb" data-box="#ffffff" data-text="#111827">Crisp Light</button>
                        <button type="button" class="neutral-btn mini-btn theme-preset" data-outer="#dfd7c8" data-box="#f5f0e6" data-text="#1c1917">Hardwood</button>
                    </div>
                    <div class="settings-row">
                        <label>Outer BG <input type="color" id="set-outer-bg"></label>
                        <label>Box BG <input type="color" id="set-box-bg"></label>
                        <label>Text <input type="color" id="set-text-color"></label>
                        <span id="contrast-status" class="contrast-pill">Contrast</span>
                    </div>
                </div>

                <div class="settings-section">
                    <strong>Units & Time Zone</strong>
                    <div class="settings-row">
                        <span>Height, Weight & Outdoor Weather</span>
                        <select id="set-units" class="ledger-select">
                            <option value="imperial">US Imperial (ft/in, lbs, °F, mph)</option>
                            <option value="metric">Metric (cm, kg, °C, km/h)</option>
                        </select>
                    </div>
                    <div class="settings-row">
                        <span>Game Time Zone</span>
                        <select id="set-timezone" class="ledger-select">
                            <option value="America/Chicago">Central (CT - Chicago/Duluth)</option>
                            <option value="America/New_York">Eastern (ET - New York)</option>
                            <option value="America/Denver">Mountain (MT - Denver)</option>
                            <option value="America/Phoenix">Arizona (MST - No DST)</option>
                            <option value="America/Los_Angeles">Pacific (PT - Los Angeles)</option>
                            <option value="America/Anchorage">Alaska (AKT)</option>
                            <option value="Pacific/Honolulu">Hawaii (HST)</option>
                            <option value="UTC">UTC</option>
                            <option value="auto">Device Local Time</option>
                        </select>
                    </div>
                </div>

                <div class="settings-section">
                    <strong>Favorites Box Rules</strong>
                    <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer;">
                        <input type="checkbox" id="set-fav-enabled">
                        <span>Show Favorites button on main launcher</span>
                    </label>
                    <div class="settings-row">
                        <span>List Organization</span>
                        <select id="set-fav-mode" class="ledger-select">
                            <option value="combined">Single Combined List (max 100)</option>
                            <option value="per_league">Separate Per-League Lists (max 25 each)</option>
                        </select>
                    </div>
                </div>

                <div class="settings-section">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem;">
                        <strong>Data Sync (NHL, MLB, MLS)</strong>
                        <span id="net-status-badge" class="note-pill hidden"></span>
                    </div>
                    <div class="settings-row">
                        <span id="last-sync-label" style="font-size:0.85rem; opacity:0.85;">Last sync: checking...</span>
                        <button type="button" id="run-sync-btn" class="neutral-btn mini-btn">Sync Now</button>
                    </div>
                </div>

                <div class="settings-section">
                    <strong>Connected Ecosystem Apps</strong>
                    <div id="ecosystem-apps-list" style="display:flex; flex-direction:column; gap:0.4rem; font-size:0.85rem;">
                        <span style="opacity:0.75;">Scanning ~/.sports_ecosystem/...</span>
                    </div>
                </div>

                <div class="settings-section">
                    <strong>Advanced: Port &amp; Mobile App Quick-Launch</strong>
                    <div class="settings-row">
                        <span>Server Port (4000&ndash;4999)</span>
                        <div style="display:flex; align-items:center; gap:0.4rem;">
                            <input type="number" id="set-app-port" class="ledger-input" min="4000" max="4999" style="width:105px; min-width:105px;">
                            <span id="docker-port-badge" class="note-pill hidden">Docker Locked</span>
                        </div>
                    </div>
                    <div class="settings-row">
                        <span style="font-size:0.82rem; opacity:0.85;">Install standalone PWA or open on phone via LAN QR</span>
                        <button type="button" id="settings-mobile-qr-btn" class="neutral-btn mini-btn">Download Android App / Phone QR</button>
                    </div>
                </div>

                <div class="settings-row" style="justify-content:flex-end;">
                    <span id="settings-msg" style="font-size:0.85rem; opacity:0.85;"></span>
                    <button type="button" id="save-settings-btn" class="neutral-btn mini-btn">Save Settings</button>
                </div>

                <div style="border-top:1px solid rgba(255,255,255,0.16); padding-top:0.75rem; text-align:center; font-size:0.84rem; opacity:0.88;">
                    Built by <strong>nc361</strong> &bull; <a href="https://github.com" target="_blank" rel="noopener noreferrer" style="color:inherit; font-weight:700; text-decoration:underline;">View Source on GitHub</a>
                </div>
            </div>
        `;
        document.body.appendChild(backdrop);

        const updateContrastPreview = () => {
            const o = document.getElementById("set-outer-bg").value;
            const b = document.getElementById("set-box-bg").value;
            const t = document.getElementById("set-text-color").value;
            applyThemeFromSettings({ ...appSettings, outer_bg: o, box_bg: b, text_color: t });
            const boxRatio = contrastRatio(b, t);
            const outerRatio = contrastRatio(o, t);
            const minRatio = Math.min(boxRatio, outerRatio);
            const pill = document.getElementById("contrast-status");
            const saveBtn = document.getElementById("save-settings-btn");
            const msgEl = document.getElementById("settings-msg");
            const pass = minRatio >= 4.5;
            pill.className = `contrast-pill ${pass ? "contrast-pass" : "contrast-warn"}`;
            pill.textContent = `${minRatio.toFixed(1)}:1 ${pass ? "• Readable" : "• Too Close to BG"}`;
            if (saveBtn) saveBtn.disabled = !pass;
            if (msgEl) msgEl.textContent = pass ? "" : "Text color is too close to Outer BG or Box BG to read.";
        };

        ["set-outer-bg", "set-box-bg", "set-text-color"].forEach(id => {
            document.getElementById(id).addEventListener("input", updateContrastPreview);
        });

        backdrop.querySelectorAll(".theme-preset").forEach(btn => {
            btn.addEventListener("click", () => {
                document.getElementById("set-outer-bg").value = btn.dataset.outer;
                document.getElementById("set-box-bg").value = btn.dataset.box;
                document.getElementById("set-text-color").value = btn.dataset.text;
                updateContrastPreview();
            });
        });

        document.getElementById("run-sync-btn").addEventListener("click", async () => {
            const btn = document.getElementById("run-sync-btn");
            const lbl = document.getElementById("last-sync-label");
            btn.disabled = true;
            btn.textContent = "Syncing...";
            lbl.textContent = "Pulling NHL, MLB & MLS feeds...";
            try {
                const res = await fetch("/api/sync", { method: "POST" });
                const data = await res.json();
                if (data.last_sync_at) {
                    appSettings.last_sync_at = data.last_sync_at;
                    lbl.textContent = `Last sync: ${formatGameDateTime(data.last_sync_at)}`;
                } else if (data.status === "busy") {
                    lbl.textContent = "Background sync in progress...";
                    for (let i = 0; i < 15; i++) {
                        await new Promise(r => setTimeout(r, 2000));
                        const fresh = await fetch("/api/settings").then(r => r.json()).catch(() => ({}));
                        if (fresh.last_sync_at && fresh.last_sync_at !== appSettings.last_sync_at) {
                            appSettings.last_sync_at = fresh.last_sync_at;
                            lbl.textContent = `Last sync: ${formatGameDateTime(fresh.last_sync_at)}`;
                            break;
                        }
                    }
                } else {
                    const fresh = await fetch("/api/settings").then(r => r.json()).catch(() => ({}));
                    if (fresh.last_sync_at) {
                        appSettings.last_sync_at = fresh.last_sync_at;
                        lbl.textContent = `Last sync: ${formatGameDateTime(fresh.last_sync_at)}`;
                    } else {
                        lbl.textContent = "Sync completed.";
                    }
                }
            } catch {
                lbl.textContent = "Sync failed — check data/sync.log";
            } finally {
                btn.disabled = false;
                btn.textContent = "Sync Now";
            }
        });

        document.getElementById("close-settings-btn").addEventListener("click", () => {
            applyThemeFromSettings(appSettings);
            backdrop.classList.add("hidden");
        });

        document.getElementById("save-settings-btn").addEventListener("click", async () => {
            const msgEl = document.getElementById("settings-msg");
            const nextSettings = {
                outer_bg: document.getElementById("set-outer-bg").value,
                box_bg: document.getElementById("set-box-bg").value,
                text_color: document.getElementById("set-text-color").value,
                units: document.getElementById("set-units").value,
                timezone: document.getElementById("set-timezone").value,
                favorites_enabled: document.getElementById("set-fav-enabled").checked ? "1" : "0",
                favorites_mode: document.getElementById("set-fav-mode").value,
                app_port: String(Math.min(4999, Math.max(4000, parseInt(document.getElementById("set-app-port").value || "4180", 10) || 4180)))
            };
            const res = await fetch("/api/settings", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ settings: nextSettings })
            });
            const data = await res.json();
            if (!res.ok) {
                msgEl.textContent = data.detail || "Error saving settings";
                return;
            }
            appSettings = { ...appSettings, ...data };
            applyThemeFromSettings(appSettings);
            msgEl.textContent = "Saved!";
            setTimeout(() => {
                msgEl.textContent = "";
                backdrop.classList.add("hidden");
                const hub = document.getElementById("hub-content");
                if (hub) {
                    const activeTab = document.querySelector(".tab-btn.active")?.dataset.tab || "scores";
                    loadTab(hub.dataset.league, activeTab);
                }
            }, 450);
        });
    }

    document.getElementById("set-outer-bg").value = appSettings.outer_bg || "#1e2229";
    document.getElementById("set-box-bg").value = appSettings.box_bg || "#2b303b";
    document.getElementById("set-text-color").value = appSettings.text_color || "#f4f6f8";
    document.getElementById("set-units").value = appSettings.units || "imperial";
    document.getElementById("set-timezone").value = appSettings.timezone || "America/Chicago";
    document.getElementById("last-sync-label").textContent = appSettings.last_sync_at ? `Last sync: ${formatGameDateTime(appSettings.last_sync_at)}` : "Last sync: Never (runs daily at 6:00 AM)";
    fetch("/api/settings").then(r => r.json()).then(fresh => {
        if (fresh && fresh.last_sync_at) {
            appSettings.last_sync_at = fresh.last_sync_at;
            document.getElementById("last-sync-label").textContent = `Last sync: ${formatGameDateTime(fresh.last_sync_at)}`;
        }
    }).catch(() => {});
    document.getElementById("set-fav-enabled").checked = appSettings.favorites_enabled === "1";
    document.getElementById("set-fav-mode").value = appSettings.favorites_mode || "combined";
    document.getElementById("set-app-port").value = appSettings.app_port || "4180";
    document.getElementById("settings-mobile-qr-btn").onclick = () => {
        backdrop.classList.add("hidden");
        openQrModal();
    };
    fetch("/api/ecosystem").then(r => r.json()).then(eco => {
        const portInput = document.getElementById("set-app-port");
        const badge = document.getElementById("docker-port-badge");
        if (eco.in_docker) {
            portInput.disabled = true;
            badge.classList.remove("hidden");
        } else {
            portInput.disabled = false;
            badge.classList.add("hidden");
        }
        const listEl = document.getElementById("ecosystem-apps-list");
        if (!eco.apps || !eco.apps.length) {
            listEl.innerHTML = `<span style="opacity:0.75;">No other ecosystem suites detected yet.</span>`;
            return;
        }
        listEl.innerHTML = eco.apps.map(a => {
            const isOnline = a.is_self || a.online !== false;
            const actionHtml = a.is_self
                ? `<span class="note-pill">Current App</span>`
                : (isOnline
                    ? `<a href="${a.local_url}" target="_blank" rel="noopener noreferrer" class="neutral-btn mini-btn" style="text-decoration:none;">Open</a>`
                    : `<span class="note-pill" style="opacity:0.65;">Offline</span>`);
            return `
                <div style="display:flex; justify-content:space-between; align-items:center; padding:0.35rem 0.55rem; background:var(--box-bg); border:1.5px solid #0d0f12; border-radius:6px; opacity:${isOnline ? '1' : '0.55'};">
                    <span><strong>${a.name}</strong> <span style="opacity:0.75;">(:${a.public_port})</span></span>
                    ${actionHtml}
                </div>
            `;
        }).join("");
    }).catch(() => {});
    fetch("/api/net-status").then(r => r.json()).then(net => {
        const netBadge = document.getElementById("net-status-badge");
        if (!netBadge) return;
        if (!net.online) {
            netBadge.textContent = net.captive_portal ? "Wi-Fi Login Required" : "Offline / Waiting for Internet";
            netBadge.classList.remove("hidden");
        } else {
            netBadge.classList.add("hidden");
        }
    }).catch(() => {});
    document.getElementById("set-box-bg").dispatchEvent(new Event("input"));
    backdrop.classList.remove("hidden");
}

async function renderFavoritesHub(hub) {
    const subNav = document.querySelector(".sub-nav");
    if (subNav) subNav.classList.add("hidden");

    const res = await fetch("/api/favorites");
    const favs = res.ok ? await res.json() : [];
    const mode = appSettings.favorites_mode || "combined";

    const renderRow = (f) => {
        const dest = f.entity_type === "team"
            ? `/sport/${f.sport}?tab=players&team=${encodeURIComponent(f.entity_id)}`
            : `/sport/${f.sport}?tab=players&q=${encodeURIComponent(f.display_name)}`;
        return `
            <div class="fav-item-row" data-fav-id="${f.id}">
                <div class="fav-link-area" onclick="window.location.href='${dest}'">
                    <div style="display:flex; align-items:center; gap:0.45rem;">
                        <span class="pos-pill">${f.sport.toUpperCase()}</span>
                        <strong>${f.display_name}</strong>
                    </div>
                    <span style="font-size:0.8rem; opacity:0.8;">${f.subtitle || f.entity_type}</span>
                </div>
                <button type="button" class="star-btn is-fav remove-fav-btn"
                    data-sport="${f.sport}"
                    data-entity-type="${f.entity_type}"
                    data-entity-id="${f.entity_id}"
                    data-display-name="${f.display_name}"
                    title="Remove favorite">★</button>
            </div>
        `;
    };

    if (!favs.length) {
        hub.innerHTML = `<div class="data-box"><p>No favorites saved yet. Click the ☆ star on any player or team card inside NBA, NFL, or WNBA to pin them here.</p></div>`;
        return;
    }

    if (mode === "per_league") {
        const leagues = ["nhl", "mlb", "mls"];
        const boxes = leagues.map(lg => {
            const list = favs.filter(f => f.sport === lg);
            return `
                <div class="data-box">
                    <div class="data-box-header">
                        <strong>${lg.toUpperCase()} Favorites</strong>
                        <span>${list.length} / 25</span>
                    </div>
                    ${list.length ? list.map(renderRow).join("") : `<p style="opacity:0.75; font-size:0.9rem;">No ${lg.toUpperCase()} favorites yet.</p>`}
                </div>
            `;
        }).join("");
        hub.innerHTML = `<div class="box-grid">${boxes}</div>`;
    } else {
        hub.innerHTML = `
            <div class="data-box">
                <div class="data-box-header">
                    <strong>All Favorites (Combined)</strong>
                    <span>${favs.length} / 100</span>
                </div>
                <div class="box-grid">${favs.map(renderRow).join("")}</div>
            </div>
        `;
    }

    hub.querySelectorAll(".remove-fav-btn").forEach(btn => {
        btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            await handleFavoriteToggle(btn);
            renderFavoritesHub(hub);
        });
    });
}


async function openQrModal() {
    let backdrop = document.getElementById("qr-backdrop");
    if (!backdrop) {
        backdrop = document.createElement("div");
        backdrop.id = "qr-backdrop";
        backdrop.className = "modal-backdrop hidden";
        backdrop.innerHTML = `
            <div class="settings-modal" role="dialog" aria-modal="true" aria-label="Phone QR Code" style="max-width:380px; text-align:center;">
                <div class="settings-row">
                    <h2 style="font-size:1.25rem;">Couch Phone View</h2>
                    <button type="button" id="close-qr-btn" class="neutral-btn mini-btn">Close</button>
                </div>
                <p style="font-size:0.88rem; opacity:0.88;">Scan with any phone camera on your home Wi-Fi to open League Ledger Vol. 2:</p>
                <div id="qr-svg-box" style="background:#ffffff; padding:1rem; border-radius:10px; border:2px solid #0d0f12; display:inline-block; margin:0 auto;"></div>
                <div id="qr-url-label" style="font-weight:800; font-size:0.95rem; word-break:break-all;"></div>
            </div>
        `;
        document.body.appendChild(backdrop);
        document.getElementById("close-qr-btn").addEventListener("click", () => backdrop.classList.add("hidden"));
        backdrop.addEventListener("click", (e) => { if (e.target === backdrop) backdrop.classList.add("hidden"); });
    }
    const res = await fetch("/api/lan-qr");
    if (res.ok) {
        const data = await res.json();
        document.getElementById("qr-svg-box").innerHTML = data.svg;
        document.getElementById("qr-url-label").textContent = data.url;
    }
    backdrop.classList.remove("hidden");
}

document.addEventListener("DOMContentLoaded", async () => {
    await syncSettingsAndFavorites();

    document.querySelectorAll(".sport-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            window.location.href = `/sport/${btn.dataset.sport}`;
        });
    });

    const hub = document.getElementById("hub-content");
    if (hub) {
        const league = hub.dataset.league;
        if (league === "favorites") {
            await renderFavoritesHub(hub);
        } else {
            const params = new URLSearchParams(window.location.search);
            const initTab = params.get("tab") || "scores";
            const initTeam = params.get("team") || "";
            const initQuery = params.get("q") || "";
            document.querySelectorAll(".tab-btn").forEach((t) => {
                t.classList.toggle("active", t.dataset.tab === initTab);
            });
            loadTab(league, initTab, initTeam, initQuery);
        }

        document.querySelectorAll(".tab-btn").forEach((tab) => {
            tab.addEventListener("click", () => {
                document.querySelectorAll(".tab-btn").forEach((t) => t.classList.remove("active"));
                tab.classList.add("active");
                loadTab(league, tab.dataset.tab);
            });
        });
    }

    document.getElementById("settings-btn")?.addEventListener("click", openSettingsModal);
    document.getElementById("qr-btn")?.addEventListener("click", openQrModal);
});

function estimatePlayoffPct(team, badgeText) {
    if (!team) return null;
    if (typeof team.stats?.playoff_pct === "number") return Math.round(team.stats.playoff_pct);
    if (badgeText === "0 P") return 0;
    const wins = Number(team.wins || 0);
    const losses = Number(team.losses || 0);
    const ties = Number(team.ties || 0);
    const gp = wins + losses + ties;
    const winPct = gp > 0 ? (wins + 0.5 * ties) / gp : 0;
    const seed = Number(team.playoff_seed || 99);
    let pct;
    if (seed <= 5) pct = Math.min(98, Math.max(75, Math.round(winPct * 115)));
    else if (seed <= 7) pct = Math.min(82, Math.max(50, Math.round(winPct * 105)));
    else if (seed <= 9) pct = Math.min(55, Math.max(20, Math.round(winPct * 75)));
    else pct = Math.min(25, Math.max(2, Math.round(winPct * 35)));
    if (badgeText === "GREEN P") return Math.max(70, pct);
    if (badgeText === "YELLOW P") return Math.min(69, Math.max(30, pct));
    if (badgeText === "RED P") return Math.min(29, Math.max(1, pct));
    return pct;
}

function renderPlayoffBadge(badgeText, team = null) {
    if (!badgeText) return "";
    let cls = "playoff-zero";
    let label = badgeText;
    let tierName = badgeText;
    if (badgeText === "GREEN P") { cls = "playoff-green"; label = "P"; tierName = "Green Tier"; }
    else if (badgeText === "YELLOW P") { cls = "playoff-yellow"; label = "P"; tierName = "Yellow Tier"; }
    else if (badgeText === "RED P") { cls = "playoff-red"; label = "P"; tierName = "Red Tier"; }
    else if (badgeText === "0 P") { cls = "playoff-zero"; label = "0 P"; tierName = "Eliminated"; }
    const pct = estimatePlayoffPct(team, badgeText);
    const tip = pct !== null
        ? (pct === 0 ? "Playoff Odds: 0% (Eliminated)" : `Playoff Odds: ~${pct}% (${tierName})`)
        : `Playoff Odds: ${badgeText}`;
    return `<span class="playoff-badge ${cls}" title="${tip}">${label}</span>`;
}

async function loadTab(league, section, presetTeam = "", presetQuery = "") {
    const hub = document.getElementById("hub-content");
    hub.innerHTML = `<p class="placeholder-msg">Loading ${section}...</p>`;

    if (section === "scores") {
        const requests = [fetch(`/api/${league}/scores`)];
        if (league === "mlb" && !cachedPlayers.length) {
            requests.push(fetch(`/api/${league}/players`));
        }
        const [sRes, pRes] = await Promise.all(requests);
        const sData = await sRes.json();
        cachedGames = sData.games;
        if (pRes) {
            const pData = await pRes.json();
            cachedPlayers = pData.players;
        }
        renderScores(hub, league, cachedGames);
    } else if (section === "standings") {
        const res = await fetch(`/api/${league}/standings`);
        const data = await res.json();
        renderStandings(hub, league, data.teams);
    } else if (section === "teams") {
        const res = await fetch(`/api/${league}/teams`);
        const data = await res.json();
        cachedTeams = data.teams;
        renderTeams(hub, league, data.teams);
    } else if (section === "players") {
        const requests = [
            fetch(`/api/${league}/players`),
            cachedTeams.length ? Promise.resolve(null) : fetch(`/api/${league}/teams`),
            league === "mlb" && !cachedGames.length ? fetch(`/api/${league}/scores`) : Promise.resolve(null)
        ];
        const [pRes, tRes, gRes] = await Promise.all(requests);
        const pData = await pRes.json();
        cachedPlayers = pData.players;
        if (tRes) {
            const tData = await tRes.json();
            cachedTeams = tData.teams;
        }
        if (gRes) {
            const gData = await gRes.json();
            cachedGames = gData.games;
        }
        renderPlayersShell(hub, league, presetTeam, presetQuery);
    }
}

let scoreSortOrder = "newest";
let showAllScores = false;
const SCORE_PAGE_CAP = 36;

function renderScores(hub, league, games) {
    if (!games.length) {
        hub.innerHTML = `<div class="data-box"><p>No games scheduled in the current window.</p></div>`;
        return;
    }

    const sortedGames = [...games].sort((a, b) => {
        const tA = new Date(a.game_date || 0).getTime();
        const tB = new Date(b.game_date || 0).getTime();
        return scoreSortOrder === "newest" ? tB - tA : tA - tB;
    });

    const hasMore = sortedGames.length > SCORE_PAGE_CAP;
    const visibleGames = (showAllScores || !hasMore)
        ? sortedGames
        : sortedGames.slice(0, SCORE_PAGE_CAP);

    const weekBanner = league === "mlb" && visibleGames[0]?.meta?.week
        ? `<div class="data-box" style="margin-bottom:0.75rem; flex-direction:row; justify-content:space-between; align-items:center;">
               <strong>NFL Week ${visibleGames[0].meta.week} Pick'em & Matchup Slate</strong>
               <span style="font-size:0.85rem; opacity:0.85;">Click any matchup card to inspect injuries & rosters</span>
           </div>`
        : "";

    const controlsBar = `
        <div class="data-box" style="margin-bottom:1rem; padding:0.6rem 0.9rem; flex-direction:row; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap;">
            <span style="font-size:0.85rem; opacity:0.85;">
                Showing <strong>${visibleGames.length}</strong> of <strong>${sortedGames.length}</strong> games
            </span>
            <div style="display:flex; gap:0.5rem; align-items:center;">
                <button id="toggle-score-sort" class="rel-chip" type="button">
                    Order: ${scoreSortOrder === "newest" ? "Newest First &darr;" : "Oldest First &uarr;"}
                </button>
            </div>
        </div>
    `;

    const cards = visibleGames.map((g, idx) => {
        const [state, detail] = (g.status || "pre|Scheduled").split("|");
        const awayLogo = g.away_info?.logo_url ? `<img class="team-logo-sm" src="${g.away_info.logo_url}" alt="">` : "";
        const homeLogo = g.home_info?.logo_url ? `<img class="team-logo-sm" src="${g.home_info.logo_url}" alt="">` : "";
        const awayScore = g.away_score !== null ? g.away_score : "-";
        const homeScore = g.home_score !== null ? g.home_score : "-";

        const awayP = league === "mlb" ? renderPlayoffBadge(g.away_info?.stats?.playoff_badge, g.away_info) : "";
        const homeP = league === "mlb" ? renderPlayoffBadge(g.home_info?.stats?.playoff_badge, g.home_info) : "";

        const lineInfo = g.meta?.spread || g.meta?.over_under
            ? `<span style="font-size:0.8rem; font-weight:700;">${[g.meta.spread, g.meta.over_under].filter(Boolean).join(" | ")}</span>`
            : "";

        const weatherLine = league === "mlb"
            ? `<div style="display:flex; justify-content:space-between; font-size:0.8rem; opacity:0.85;">
                   <span>${g.venue || ""}</span>
                   <span>Weather: <strong>${formatWeather(g.meta?.weather)}</strong></span>
               </div>`
            : "";

        const awayInj = cachedPlayers.filter((p) => p.team_code === g.away_team && p.injury_status);
        const homeInj = cachedPlayers.filter((p) => p.team_code === g.home_team && p.injury_status);

        const expandableDrawer = league === "mlb"
            ? `<div class="player-detail-box hidden" id="matchup-${idx}">
                   <div><strong>${g.away_team} Injuries:</strong> ${awayInj.length ? awayInj.map((p) => `${p.full_name} (${p.position} - ${p.injury_status})`).join(", ") : "None listed"}</div>
                   <div><strong>${g.home_team} Injuries:</strong> ${homeInj.length ? homeInj.map((p) => `${p.full_name} (${p.position} - ${p.injury_status})`).join(", ") : "None listed"}</div>
                   <div class="chip-wrap" style="margin-top:0.25rem;">
                       <button class="rel-chip open-team-roster" data-team="${g.away_team}" type="button">View ${g.away_team} Roster &rarr;</button>
                       <button class="rel-chip open-team-roster" data-team="${g.home_team}" type="button">View ${g.home_team} Roster &rarr;</button>
                   </div>
               </div>`
            : "";

        return `
            <div class="data-box ${league === "mlb" ? "player-card matchup-card" : ""}" data-matchup-idx="${idx}">
                <div class="data-box-header">
                    <span><strong>${detail || state.toUpperCase()}</strong></span>
                    <span>${formatGameDateTime(g.game_date) || ""}</span>
                </div>
                ${(lineInfo || g.broadcast || g.venue) ? `<div style="font-size:0.78rem; opacity:0.78;">${[lineInfo, g.broadcast, g.venue].filter(Boolean).join(" &bull; ")}</div>` : ""}
                <div class="team-row">
                    <div class="team-ident">${awayLogo}<span>${g.away_team}</span>${awayP}</div>
                    <span class="score-num">${awayScore}</span>
                </div>
                <div class="team-row">
                    <div class="team-ident">${homeLogo}<span>${g.home_team}</span>${homeP}</div>
                    <span class="score-num">${homeScore}</span>
                </div>
                ${weatherLine}
                ${expandableDrawer}
            </div>
        `;
    }).join("");

    const footerToggle = hasMore
        ? `<div style="margin-top:1rem; display:flex; justify-content:center;">
               <button id="toggle-score-cap" class="rel-chip" type="button" style="padding:0.5rem 1.1rem; font-weight:700;">
                   ${showAllScores ? `Show Latest ${SCORE_PAGE_CAP} Games` : `Show All ${sortedGames.length} Games`}
               </button>
           </div>`
        : "";

    hub.innerHTML = `${weekBanner}${controlsBar}<div class="box-grid">${cards}</div>${footerToggle}`;

    const sortBtn = document.getElementById("toggle-score-sort");
    if (sortBtn) {
        sortBtn.addEventListener("click", () => {
            scoreSortOrder = scoreSortOrder === "newest" ? "oldest" : "newest";
            renderScores(hub, league, games);
        });
    }

    const capBtn = document.getElementById("toggle-score-cap");
    if (capBtn) {
        capBtn.addEventListener("click", () => {
            showAllScores = !showAllScores;
            renderScores(hub, league, games);
        });
    }

    if (league === "mlb") {
        hub.querySelectorAll(".matchup-card").forEach((card) => {
            card.addEventListener("click", (e) => {
                if (e.target.closest("button")) return;
                const idx = card.dataset.matchupIdx;
                document.getElementById(`matchup-${idx}`)?.classList.toggle("hidden");
            });
        });

        hub.querySelectorAll(".open-team-roster").forEach((btn) => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const code = btn.dataset.team;
                document.querySelectorAll(".tab-btn").forEach((t) => t.classList.remove("active"));
                document.querySelector('.tab-btn[data-tab="players"]')?.classList.add("active");
                loadTab(league, "players", code);
            });
        });
    }
}

function renderStandings(hub, league, teams) {
    if (!teams.length) {
        hub.innerHTML = `<div class="data-box"><p>No standings available yet.</p></div>`;
        return;
    }

    const groups = {};
    teams.forEach((t) => {
        const conf = t.conference || "League";
        groups[conf] = groups[conf] || [];
        groups[conf].push(t);
    });

    const boxes = Object.entries(groups).map(([conf, list]) => {
        const recHeader = league === "nhl" ? "W-L-OTL" : (league === "mls" ? "W-D-L" : "W-L");
        const statHeader = (league === "nhl" || league === "mls") ? "PTS" : "PCT";

        const rows = list.map((t, i) => {
            const s = t.stats || {};
            const pBadge = renderPlayoffBadge(s.playoff_badge, t);
            const otl = Number(t.ot_losses ?? s.otLosses ?? 0);
            const draws = Number(t.ties ?? s.ties ?? 0);
            const pts = Number(t.points ?? s.points ?? 0);
            const rec = league === "nhl"
                ? `${t.wins}-${t.losses}-${otl}`
                : (league === "mls" ? `${t.wins}-${draws}-${t.losses}` : `${t.wins}-${t.losses}`);
            const statCell = (league === "nhl" || league === "mls")
                ? `<strong>${pts}</strong>`
                : Number(t.win_pct || 0).toFixed(3);
            return `
                <tr>
                    <td>${t.playoff_seed || i + 1}</td>
                    <td>
                        <div class="team-ident">
                            ${t.logo_url ? `<img class="team-logo-sm" src="${t.logo_url}" alt="">` : ""}
                            <span>${t.city} ${t.name}</span>
                            ${pBadge}
                        </div>
                    </td>
                    <td>${rec}</td>
                    <td>${statCell}</td>
                    <td>${t.streak || "-"}</td>
                </tr>
            `;
        }).join("");

        return `
            <div class="data-box">
                <div class="data-box-header"><strong>${conf}</strong></div>
                <table class="standings-table">
                    <thead>
                        <tr><th>#</th><th>Team</th><th>${recHeader}</th><th>${statHeader}</th><th>STRK</th></tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        `;
    }).join("");

    hub.innerHTML = `<div class="standings-wrap">${boxes}</div>`;
}

function buildTeamYtdHtml(league, t) {
    const s = t.stats || {};
    const items = [];

    if (league === "mlb") {
        if (s.pointsFor) items.push(["RS", s.pointsFor]);
        if (s.pointsAgainst) items.push(["RA", s.pointsAgainst]);
        const diff = s.pointDifferential || s.differential;
        if (diff) items.push(["DIFF", diff]);
        if (s.Home) items.push(["HOME", s.Home]);
        if (s.Road) items.push(["ROAD", s.Road]);
        if (s["Last Ten Games"]) items.push(["L10", s["Last Ten Games"]]);
    } else if (league === "nhl") {
        if (s.points !== undefined) items.push(["PTS", s.points]);
        if (s.pointsFor) items.push(["GF", s.pointsFor]);
        if (s.pointsAgainst) items.push(["GA", s.pointsAgainst]);
        const diff = s.pointDifferential || s.differential;
        if (diff) items.push(["DIFF", diff]);
        if (s.Home) items.push(["HOME", s.Home]);
        if (s.Road) items.push(["ROAD", s.Road]);
        if (s["Last Ten Games"]) items.push(["L10", s["Last Ten Games"]]);
    } else {
        if (s.points !== undefined) items.push(["PTS", s.points]);
        if (s.pointsFor) items.push(["GF", s.pointsFor]);
        if (s.pointsAgainst) items.push(["GA", s.pointsAgainst]);
        const diff = s.pointDifferential || s.differential;
        if (diff) items.push(["DIFF", diff]);
        if (s.Home) items.push(["HOME", s.Home]);
        if (s.Road) items.push(["ROAD", s.Road]);
    }

    const strk = s.streak || t.streak;
    if (strk) items.push(["STRK", strk]);

    if (!items.length) return "";

    const pills = items.map(([label, val]) => `
        <div style="display:flex; flex-direction:column; align-items:center; padding:3px 6px; border:1px solid rgba(128,128,128,0.35); border-radius:6px; min-width:44px;">
            <span style="font-size:0.65rem; opacity:0.75; letter-spacing:0.03em;">${label}</span>
            <strong style="font-size:0.78rem;">${val}</strong>
        </div>
    `).join("");

    return `<div class="team-ytd-strip" style="display:flex; flex-wrap:wrap; gap:5px; margin:8px 0 6px;">${pills}</div>`;
}

function renderTeams(hub, league, teams) {
    const cards = teams.map((t) => {
        const pBadge = league === "mlb" ? renderPlayoffBadge(t.stats?.playoff_badge, t) : "";
        const shortConf = (t.conference || "")
            .replace("American Football Conference", "AFC")
            .replace("National Football Conference", "NFC");
        const ts = t.stats || {};
        const otl = Number(t.ot_losses ?? ts.otLosses ?? 0);
        const draws = Number(t.ties ?? ts.ties ?? 0);
        const rec = league === "nhl" ? `${t.wins}-${t.losses}-${otl}` : (league === "mls" ? `${t.wins}-${draws}-${t.losses}` : `${t.wins}-${t.losses}`);
        const ytdHtml = buildTeamYtdHtml(league, t);
        return `
            <div class="data-box player-card" data-team-code="${t.team_code}">
                <div class="data-box-header">
                    <span style="white-space:nowrap;">${shortConf} ${t.division ? `(${t.division})` : ""} &bull; Seed #${t.playoff_seed || "-"}</span>
                    <div class="badge-row">
                        ${pBadge}
                        ${t.injured_count > 0 ? `<span class="injury-badge" title="${t.injured_count} injured player(s)">!</span>` : ""}
                    <button type="button" class="star-btn team-star-btn ${favoriteKeys.has(favKey(league, 'team', t.team_code)) ? 'is-fav' : ''}" data-sport="${league}" data-entity-type="team" data-entity-id="${t.team_code}" data-display-name="${t.city} ${t.name}" data-subtitle="${league.toUpperCase()} Team • ${rec}">${favoriteKeys.has(favKey(league, 'team', t.team_code)) ? '★' : '☆'}</button>
                    </div>
                </div>
                <div class="team-row">
                    <div class="team-ident">
                        ${t.logo_url ? `<img class="team-logo-sm" src="${t.logo_url}" alt="">` : ""}
                        <span>${t.city} ${t.name}</span>
                    </div>
                    <strong>${rec}</strong>
                </div>
                ${ytdHtml}
                <div style="font-size:0.82rem; opacity:0.8;">
                    Injured: ${t.injured_count} &bull; Click to view roster
                </div>
            </div>
        `;
    }).join("");

    hub.innerHTML = `<div class="box-grid">${cards}</div>`;

    hub.querySelectorAll(".team-star-btn").forEach((btn) => { btn.addEventListener("click", (e) => { e.stopPropagation(); handleFavoriteToggle(btn); }); });

    hub.querySelectorAll("[data-team-code]").forEach((card) => {
        card.addEventListener("click", () => {
            const code = card.dataset.teamCode;
            document.querySelectorAll(".tab-btn").forEach((t) => t.classList.remove("active"));
            document.querySelector('.tab-btn[data-tab="players"]')?.classList.add("active");
            loadTab(league, "players", code);
        });
    });
}

function renderPlayersShell(hub, league, presetTeam = "", presetQuery = "") {
    const teamOptions = cachedTeams.map(
        (t) => `<option value="${t.team_code}" ${t.team_code === presetTeam ? "selected" : ""}>${t.team_code} - ${t.name}</option>`
    ).join("");

    const wnbaFilter = league === "mls"
        ? `<label style="display:flex; align-items:center; gap:0.4rem; cursor:pointer; font-weight:600;">
               <input id="rookies-only-toggle" type="checkbox"> Rookies Only
           </label>`
        : "";

    hub.innerHTML = `
        <div class="filter-bar">
            <input id="player-search" class="ledger-input" type="search" placeholder="Search player name or position..." value="${presetQuery}">
            <select id="team-filter" class="ledger-select">
                <option value="">All Teams</option>
                ${teamOptions}
            </select>
            <label style="display:flex; align-items:center; gap:0.4rem; cursor:pointer; font-weight:600;">
                <input id="notes-only-toggle" type="checkbox"> Notes Only
            </label>
            <label style="display:flex; align-items:center; gap:0.4rem; cursor:pointer; font-weight:600;">
                <input id="injured-only-toggle" type="checkbox"> Injured (!)
            </label>
            ${wnbaFilter}
        </div>
        <div id="players-grid" class="box-grid"></div>
    `;

    const applyFilters = () => {
        const q = document.getElementById("player-search").value.toLowerCase().trim();
        const team = document.getElementById("team-filter").value;
        const notesOnly = document.getElementById("notes-only-toggle").checked;
        const injOnly = document.getElementById("injured-only-toggle").checked;
        const rookiesOnly = document.getElementById("rookies-only-toggle")?.checked || false;

        const filtered = cachedPlayers.filter((p) => {
            if (team && p.team_code !== team) return false;
            if (notesOnly && !p.has_note) return false;
            if (injOnly && !p.injury_status) return false;
            if (rookiesOnly && (p.bio?.experience ?? 0) !== 0) return false;
            if (q && !p.full_name.toLowerCase().includes(q) && !(p.position || "").toLowerCase().includes(q)) return false;
            return true;
        });

        renderPlayerCards(document.getElementById("players-grid"), league, filtered);
    };

    document.getElementById("player-search").addEventListener("input", applyFilters);
    document.getElementById("team-filter").addEventListener("change", applyFilters);
    document.getElementById("notes-only-toggle").addEventListener("change", applyFilters);
    document.getElementById("injured-only-toggle").addEventListener("change", applyFilters);
    document.getElementById("rookies-only-toggle")?.addEventListener("change", applyFilters);

    applyFilters();
}

function buildNflRelationalAndWeatherBlock(p) {
    const pos = (p.overrides?.position || p.position || "").toUpperCase();
    const teamRoster = cachedPlayers.filter((tm) => tm.team_code === p.team_code && tm.player_ext_id !== p.player_ext_id);

    const qbs = teamRoster.filter((tm) => (tm.position || "").toUpperCase() === "QB");
    const catchers = teamRoster.filter((tm) => ["WR", "TE"].includes((tm.position || "").toUpperCase()));
    const oline = teamRoster.filter((tm) => ["OT", "OG", "C", "G", "T", "OL"].includes((tm.position || "").toUpperCase()));

    const renderChips = (list, limit = 8) => {
        if (!list.length) return `<span style="opacity:0.7; font-size:0.8rem;">None listed</span>`;
        return list.slice(0, limit).map(
            (x) => `<button class="rel-chip jump-player-btn" data-name="${x.full_name}" data-team="${x.team_code}" type="button">${x.full_name} (${x.position}${x.injury_status ? " !" : ""})</button>`
        ).join("");
    };

    let relHtml = "";
    if (pos === "QB") {
        relHtml = `
            <div class="rel-box">
                <div><strong>Pass-Catcher Tree (WR/TE):</strong></div>
                <div class="chip-wrap">${renderChips(catchers, 10)}</div>
                <div style="margin-top:0.25rem;"><strong>Offensive Line:</strong></div>
                <div class="chip-wrap">${renderChips(oline, 8)}</div>
            </div>
        `;
    } else if (["WR", "TE"].includes(pos)) {
        relHtml = `
            <div class="rel-box">
                <div><strong>Quarterback(s):</strong></div>
                <div class="chip-wrap">${renderChips(qbs, 4)}</div>
            </div>
        `;
    } else if (pos === "RB" || pos === "FB") {
        relHtml = `
            <div class="rel-box">
                <div><strong>Quarterback(s):</strong></div>
                <div class="chip-wrap">${renderChips(qbs, 4)}</div>
                <div style="margin-top:0.25rem;"><strong>Offensive Line:</strong></div>
                <div class="chip-wrap">${renderChips(oline, 8)}</div>
            </div>
        `;
    }

    const nextGame = cachedGames.find((g) => g.home_team === p.team_code || g.away_team === p.team_code);
    const isIndoor = nextGame?.meta?.indoor ?? false;
    const weatherLabel = isIndoor ? "N/A" : (nextGame?.meta?.weather || "Outdoor TBD");
    const weatherSplits = p.overrides?.weather_splits || "";

    const weatherHtml = `
        <div class="rel-box">
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <span><strong>Upcoming Game Weather:</strong></span>
                <span class="weather-pill ${isIndoor ? "indoor" : "toggle-weather-splits"}" data-pid="${p.player_ext_id}" title="${isIndoor ? "Indoor stadium" : "Click to toggle outdoor performance notes"}">${isIndoor ? "N/A" : `${weatherLabel} <span class="wtick">&#9656;</span>`}</span>
            </div>
            ${!isIndoor ? `
                <div class="hidden" id="wsplits-${p.player_ext_id}" style="margin-top:0.35rem;">
                    <div style="font-size:0.8rem; opacity:0.85;">Historical outdoor condition notes: <strong>${weatherSplits || "None saved"}</strong></div>
                    <div class="inline-edit-row" style="margin-top:0.3rem;">
                        <input class="ledger-input override-input" data-pid="${p.player_ext_id}" data-field="weather_splits" placeholder="e.g. Strong in wind/cold, struggles in rain" value="${weatherSplits}">
                        <button class="neutral-btn mini-btn save-override-btn" data-pid="${p.player_ext_id}" data-field="weather_splits" type="button">Save Weather</button>
                    </div>
                </div>
            ` : ""}
        </div>
    `;

    return relHtml + weatherHtml;
}

function buildYtdStatsBlock(p) {
    const items = p.stats?.items || [];
    const label = p.stats?.season_label || "Season YTD";
    if (!items.length) {
        return `<div style="background:rgba(255,255,255,0.04); padding:0.45rem 0.6rem; border-radius:6px; border:1px solid rgba(255,255,255,0.1); font-size:0.82rem; opacity:0.8;"><strong>${label}:</strong> 0 GP &mdash; No season stats logged yet</div>`;
    }
    const cells = items.map((it) => `
        <div style="text-align:center; padding:0.25rem 0.4rem; background:rgba(0,0,0,0.18); border-radius:4px; min-width:44px;">
            <div style="font-size:0.68rem; opacity:0.75; text-transform:uppercase;">${it.label}</div>
            <div style="font-size:0.88rem; font-weight:700;">${it.value}</div>
        </div>
    `).join("");
    return `
        <div style="background:rgba(255,255,255,0.04); padding:0.5rem 0.6rem; border-radius:6px; border:1px solid rgba(255,255,255,0.12);">
            <div style="font-size:0.76rem; font-weight:700; margin-bottom:0.35rem; opacity:0.88;">${label}</div>
            <div style="display:flex; flex-wrap:wrap; gap:0.35rem;">${cells}</div>
        </div>
    `;
}

function renderPlayerCards(container, league, players) {
    if (!players.length) {
        container.innerHTML = `<div class="data-box"><p>No matching players found.</p></div>`;
        return;
    }

    container.innerHTML = players.slice(0, 120).map((p) => {
        const pos = p.overrides?.position || p.position || "-";
        const customRole = p.overrides?.role_tag || "";
        const injured = Boolean(p.injury_status);
        const expYears = p.bio?.experience ?? 0;
        const isRookie = expYears === 0;

        const lastCollegeGame = p.overrides?.last_college_game || p.bio?.last_college_game || "";
        const offseasonLeague = p.overrides?.offseason_league || p.bio?.offseason_league || "";

        const teammatesInjured = cachedPlayers.filter(
            (tm) => tm.team_code === p.team_code && tm.injury_status && tm.player_ext_id !== p.player_ext_id
        );

        let wnbaHeaderBadge = "";
        let wnbaWorkloadBlock = "";

        if (league === "mls") {
            if (isRookie) {
                wnbaHeaderBadge = `<span class="pos-pill" style="background:#065f46; color:#ecfdf5;">ROOKIE</span>`;
                wnbaWorkloadBlock = `
                    <div style="background:rgba(6,95,70,0.22); padding:0.5rem; border-radius:6px; border:1px solid rgba(255,255,255,0.12);">
                        <div><strong>Rookie (${p.bio?.college || "College"}):</strong> Last College Game: <strong>${lastCollegeGame || "Not set"}</strong></div>
                        <div class="inline-edit-row" style="margin-top:0.4rem;">
                            <input class="ledger-input override-input" data-pid="${p.player_ext_id}" data-field="last_college_game" placeholder="Last college game (e.g. Apr 6, 2026)" value="${lastCollegeGame}">
                            <button class="neutral-btn mini-btn save-override-btn" data-pid="${p.player_ext_id}" data-field="last_college_game" type="button">Save Date</button>
                        </div>
                    </div>
                `;
            } else {
                if (offseasonLeague) {
                    wnbaHeaderBadge = `<span class="pos-pill" style="background:#92400e; color:#fef3c7;">${offseasonLeague}</span>`;
                }
                wnbaWorkloadBlock = `
                    <div style="background:rgba(146,64,14,0.2); padding:0.5rem; border-radius:6px; border:1px solid rgba(255,255,255,0.12);">
                        <div><strong>Off-Season / Unrivaled Workload:</strong> <strong>${offseasonLeague || "None logged"}</strong></div>
                        <div class="inline-edit-row" style="margin-top:0.4rem;">
                            <input class="ledger-input override-input" data-pid="${p.player_ext_id}" data-field="offseason_league" placeholder="e.g. Unrivaled, Turkey, EuroLeague" value="${offseasonLeague}">
                            <button class="neutral-btn mini-btn save-override-btn" data-pid="${p.player_ext_id}" data-field="offseason_league" type="button">Save Workload</button>
                        </div>
                    </div>
                `;
            }
        }

        const nflBlock = league === "mlb" ? buildNflRelationalAndWeatherBlock(p) : "";

        return `
            <div class="data-box player-card" data-pid="${p.player_ext_id}">
                <div class="data-box-header">
                    <span><strong>${p.team_code}</strong> #${p.jersey_number || "-"}</span>
                    <div class="badge-row">
                        ${wnbaHeaderBadge}
                        ${p.has_note ? `<span class="note-pill">NOTE</span>` : ""}
                        ${injured ? `<span class="injury-badge" title="${p.injury_status}: ${p.injury_detail}">!</span>` : ""}
                        <span class="pos-pill">${pos}</span>
                    <button type="button" class="star-btn player-star-btn ${favoriteKeys.has(favKey(league, 'player', p.player_ext_id)) ? 'is-fav' : ''}" data-sport="${league}" data-entity-type="player" data-entity-id="${p.player_ext_id}" data-display-name="${p.full_name}" data-subtitle="${pos} • ${p.team_code}">${favoriteKeys.has(favKey(league, 'player', p.player_ext_id)) ? '★' : '☆'}</button>
                    </div>
                </div>
                <div class="team-row">
                    <strong>${p.full_name}</strong>
                    <span style="font-size:0.82rem; opacity:0.8;">${customRole}</span>
                </div>
                <div class="player-detail-box hidden" id="detail-${p.player_ext_id}">
                    <div>
                        <strong>Bio:</strong> ${formatHeight(p.bio?.display_height)} &bull; ${formatWeight(p.bio?.display_weight)} &bull; Age ${p.bio?.age || "-"} &bull; ${isRookie ? "Rookie" : `Exp ${expYears} yr`}
                    </div>
                    ${buildYtdStatsBlock(p)}
                    ${wnbaWorkloadBlock}
                    ${nflBlock}
                    ${injured ? `<div style="color:#fca5a5;"><strong>Injury (${p.injury_status}):</strong> ${p.injury_detail}</div>` : ""}
                    <div>
                        <strong>Team Health (${p.team_code} Out/Quest):</strong>
                        ${teammatesInjured.length ? teammatesInjured.map((t) => `${t.full_name} (${t.injury_status})`).join(", ") : "All teammates healthy"}
                    </div>
                    <div class="inline-edit-row">
                        <input class="ledger-input override-input" data-pid="${p.player_ext_id}" data-field="role_tag" placeholder="Custom role/tag (e.g. Starter, WR1)" value="${customRole}">
                        <button class="neutral-btn mini-btn save-override-btn" data-pid="${p.player_ext_id}" data-field="role_tag" type="button">Save Tag</button>
                    </div>
                    <div>
                        <label style="font-size:0.8rem; font-weight:700;">Scouting Note (120 words max):</label>
                        <textarea class="ledger-textarea note-input" data-pid="${p.player_ext_id}" rows="3" style="width:100%; margin-top:0.25rem;" placeholder="Add personal scouting notes...">${p.note_text || ""}</textarea>
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:0.35rem;">
                            <span class="word-counter" id="wc-${p.player_ext_id}" style="font-size:0.78rem; opacity:0.75;">${p.note_text ? p.note_text.trim().split(/\s+/).length : 0}/120 words</span>
                            <button class="neutral-btn mini-btn save-note-btn" data-pid="${p.player_ext_id}" type="button">Save Note</button>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join("");

    container.querySelectorAll(".player-star-btn").forEach((btn) => { btn.addEventListener("click", (e) => { e.stopPropagation(); handleFavoriteToggle(btn); }); });

    container.querySelectorAll(".player-card").forEach((card) => {
        card.addEventListener("click", (e) => {
            if (e.target.closest("input, textarea, button, .toggle-weather-splits")) return;
            const pid = card.dataset.pid;
            document.getElementById(`detail-${pid}`)?.classList.toggle("hidden");
        });
    });

    container.querySelectorAll(".toggle-weather-splits").forEach((pill) => {
        pill.addEventListener("click", (e) => {
            e.stopPropagation();
            const pid = pill.dataset.pid;
            const box = document.getElementById(`wsplits-${pid}`);
            if (!box) return;
            const nowHidden = box.classList.toggle("hidden");
            const tick = pill.querySelector(".wtick");
            if (tick) tick.innerHTML = nowHidden ? "&#9656;" : "&#9662;";
        });
    });

    container.querySelectorAll(".jump-player-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const searchInput = document.getElementById("player-search");
            const teamSelect = document.getElementById("team-filter");
            if (teamSelect) teamSelect.value = btn.dataset.team;
            if (searchInput) {
                searchInput.value = btn.dataset.name;
                searchInput.dispatchEvent(new Event("input"));
            }
        });
    });

    container.querySelectorAll(".save-override-btn").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const pid = btn.dataset.pid;
            const field = btn.dataset.field || "role_tag";
            const input = container.querySelector(`.override-input[data-pid="${pid}"][data-field="${field}"]`);
            const originalLabel = btn.textContent;
            await fetch(`/api/${league}/players/${pid}/override`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ field_name: field, field_value: input.value })
            });
            const target = cachedPlayers.find((x) => x.player_ext_id === pid);
            if (target) {
                target.overrides = target.overrides || {};
                target.overrides[field] = input.value.trim();
            }
            btn.textContent = "Saved!";
            setTimeout(() => (btn.textContent = originalLabel), 1200);
        });
    });

    container.querySelectorAll(".save-note-btn").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const pid = btn.dataset.pid;
            const textarea = container.querySelector(`.note-input[data-pid="${pid}"]`);
            const res = await fetch(`/api/${league}/players/${pid}/note`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ note_text: textarea.value })
            });
            const data = await res.json();
            textarea.value = data.note_text;
            document.getElementById(`wc-${pid}`).textContent = `${data.word_count}/120 words`;
            const target = cachedPlayers.find((x) => x.player_ext_id === pid);
            if (target) {
                target.note_text = data.note_text;
                target.has_note = data.word_count > 0;
            }
            btn.textContent = "Saved!";
            setTimeout(() => (btn.textContent = "Save Note"), 1200);
        });
    });
}

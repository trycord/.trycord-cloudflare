(function() {
	// announcement-runtime/announcement-banner.js
	const ANNOUNCEMENT_CHANGED = "trycord:announcements-changed";
	function safeAnnouncementPath(value) {
		if (typeof value !== "string" || value.length > 512 || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(value)) return null;
		try {
			return new URL(value, "https://trycord.invalid").origin === "https://trycord.invalid" ? value : null;
		} catch {
			return null;
		}
	}
	// announcement-runtime/announcement-manager.js
	function el(tag, attrs = {}, text) {
		const node = document.createElement(tag);
		for (const [key, value] of Object.entries(attrs)) if (key === "class") node.className = value;
		else if (key === "checked") node.checked = value;
		else node.setAttribute(key, value);
		if (text !== void 0) node.textContent = text;
		return node;
	}
	function button(text, fn, danger = false) {
		const node = el("button", {
			type: "button",
			class: danger ? "tc-announcement-action tc-announcement-danger" : "tc-announcement-action"
		}, text);
		node.addEventListener("click", fn);
		return node;
	}
	function field(name, input) {
		const wrap = el("label", { class: "tc-announcement-field" });
		wrap.append(el("span", {}, name), input);
		return wrap;
	}
	function expiryInput(value) {
		if (!value) return "";
		const date = new Date(value);
		return Number.isFinite(date.valueOf()) ? (/* @__PURE__ */ new Date(date.valueOf() - date.getTimezoneOffset() * 6e4)).toISOString().slice(0, 16) : "";
	}
	async function mountAnnouncementManager(root, api, { onChange = () => {}, allowLegacy = false } = {}) {
		const shell = el("section", {
			class: "tc-announcement-manager",
			"aria-label": "System announcements"
		});
		const header = el("div", { class: "tc-announcement-heading" });
		header.append(el("h2", {}, "System-wide announcements"), el("p", {}, "Post information, maintenance warnings or critical notices. Choose whether visitors can also see them at the top of the public homepage."));
		const status = el("p", {
			role: "status",
			class: "tc-announcement-status"
		}, "Checking publishing access…");
		const list = el("div", { class: "tc-announcement-list" });
		const editor = el("div", { class: "tc-announcement-editor" });
		shell.append(header, status, editor, list);
		root.append(shell);
		let rows = [], publicSupported = false, current = null, busy = false;
		function changed() {
			window.dispatchEvent(new Event(ANNOUNCEMENT_CHANGED));
			onChange();
		}
		function report(error) {
			status.textContent = String(error?.message || "Announcement request failed.");
		}
		async function load() {
			const result = await api.all();
			if (!Array.isArray(result)) throw new Error("The backend did not return an announcement list.");
			rows = result;
			renderList();
		}
		function renderList() {
			list.replaceChildren();
			if (!rows.length) {
				list.append(el("p", {}, "No announcements yet."));
				return;
			}
			for (const row of rows) {
				const card = el("article", { class: "tc-announcement-card" });
				const top = el("div", { class: "tc-announcement-card-top" });
				const expired = !!row.expiresAt && Date.parse(row.expiresAt) <= Date.now();
				top.append(el("strong", {}, row.level === "critical" ? "Critical" : row.level === "warning" ? "Warning" : "Information"), el("span", {}, expired ? "Expired" : row.active ? "Live" : "Retired"));
				card.append(top, el("p", { class: "tc-announcement-body" }, row.body), el("p", { class: "tc-announcement-meta" }, row.showOnHomepage ? "App + public homepage" : "Signed-in app only"));
				if (row.expiresAt) card.append(el("p", { class: "tc-announcement-meta" }, "Expires: " + new Date(row.expiresAt).toLocaleString()));
				const controls = el("div", { class: "tc-announcement-controls" });
				const active = button(row.active ? "Retire" : "Reactivate", async () => mutate(() => api.update(row.id, { active: !row.active })));
				active.disabled = !row.active && expired;
				if (active.disabled) active.title = "Edit the expired notice and change its expiry first.";
				controls.append(button("Edit", () => compose(row)), active);
				controls.append(button("Delete", () => {
					if (busy) return;
					const confirm = el("div", {
						class: "tc-announcement-confirm",
						role: "group",
						"aria-label": "Confirm deletion"
					});
					const existing = card.querySelector(".tc-announcement-confirm");
					if (existing) {
						existing.remove();
						return;
					}
					confirm.append(el("p", {}, "Delete this announcement permanently from the entire instance?"), button("Cancel", () => confirm.remove()), button("Delete permanently", () => mutate(() => api.remove(row.id)), true));
					card.append(confirm);
				}, true));
				card.append(controls);
				list.append(card);
			}
		}
		async function mutate(fn) {
			if (busy) return;
			busy = true;
			shell.setAttribute("aria-busy", "true");
			try {
				await fn();
				await load();
				changed();
				status.textContent = "Saved.";
			} catch (error) {
				report(error);
			} finally {
				busy = false;
				shell.removeAttribute("aria-busy");
			}
		}
		function compose(row = null) {
			if (busy) return;
			current = row;
			editor.replaceChildren();
			const form = el("form", { class: "tc-announcement-form" });
			const body = el("textarea", {
				rows: "4",
				maxlength: "500",
				required: "required"
			});
			body.value = row?.body || "";
			const level = el("select");
			for (const [value, name] of [
				["info", "Information"],
				["warning", "Warning"],
				["critical", "Critical"]
			]) level.append(el("option", { value }, name));
			level.value = row?.level || "info";
			const href = el("input", {
				type: "text",
				maxlength: "512",
				placeholder: "/status"
			});
			href.value = row?.linkHref || "";
			const label = el("input", {
				type: "text",
				maxlength: "64",
				placeholder: "Details"
			});
			label.value = row?.linkLabel || "";
			const expiry = el("input", { type: "datetime-local" });
			expiry.value = expiryInput(row?.expiresAt);
			const homepage = el("input", {
				type: "checkbox",
				checked: row?.showOnHomepage === true
			});
			homepage.disabled = !publicSupported;
			const visibility = el("label", { class: "tc-announcement-audience" });
			visibility.append(homepage, el("span", {}, "Also show on the public homepage"));
			const controls = el("div", { class: "tc-announcement-controls" });
			const submit = el("button", {
				type: "submit",
				class: "tc-announcement-action tc-announcement-primary"
			}, row ? "Save changes" : "Publish announcement");
			controls.append(submit, button("Cancel", () => {
				current = null;
				editor.replaceChildren(newButton);
			}));
			form.append(el("h3", {}, row ? "Edit announcement" : "New announcement"), field("Announcement text", body), field("Severity", level), field("Link path (optional)", href), field("Link label (optional)", label), field("Expires at (optional)", expiry), visibility, el("small", {}, publicSupported ? "Anyone visiting the website, including signed-out visitors, can read public notices." : "The public homepage needs an updated backend."), controls);
			form.addEventListener("submit", async (event) => {
				event.preventDefault();
				if (busy) return;
				const linkHref = href.value.trim() ? safeAnnouncementPath(href.value.trim()) : null;
				if (href.value.trim() && !linkHref) {
					status.textContent = "Use a safe same-instance path, for example /status.";
					return;
				}
				const expiresAt = expiry.value ? new Date(expiry.value).toISOString() : null;
				const data = {
					body: body.value.trim(),
					level: level.value,
					linkHref,
					linkLabel: linkHref ? label.value.trim() || null : null,
					expiresAt,
					...publicSupported ? { showOnHomepage: homepage.checked } : {}
				};
				if (!data.body) return;
				submit.disabled = true;
				await mutate(async () => {
					const saved = current ? await api.update(current.id, data) : await api.create(data);
					if (!saved?.id || homepage.checked && saved.showOnHomepage !== true) throw new Error("The backend did not confirm the requested announcement. Reload before retrying.");
					current = null;
					editor.replaceChildren(newButton);
				});
				submit.disabled = false;
			});
			editor.append(form);
			body.focus();
		}
		const newButton = button("New announcement", () => compose());
		newButton.classList.add("tc-announcement-primary");
		try {
			await load();
			try {
				publicSupported = (await api.capabilities())?.showOnHomepage === true;
			} catch {}
			if (publicSupported || allowLegacy) editor.append(newButton);
			else {
				list.replaceChildren();
				throw new Error("The installed backend does not support this announcement manager. Update the backend first.");
			}
			status.textContent = publicSupported ? "Ready to publish." : "App publishing available; public homepage requires a backend update.";
		} catch (error) {
			report(error);
		}
	}
	// announcement-runtime/session.js
	function origin(value) {
		try {
			const url = new URL(value);
			const loopback = [
				"localhost",
				"127.0.0.1",
				"[::1]"
			].includes(url.hostname);
			if (url.protocol !== "https:" && !(loopback && location.protocol === "http:") || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
			return url.origin;
		} catch {
			return null;
		}
	}
	const CONFIG_DEADLINE_MS = 6e3;
	const REQUEST_DEADLINE_MS = 8e3;
	async function bounded(operation, ms, message) {
		const controller = new AbortController();
		let timer;
		const deadline = new Promise((_, reject) => {
			timer = setTimeout(() => {
				reject(new Error(message));
				controller.abort();
			}, ms);
		});
		try {
			return await Promise.race([Promise.resolve().then(() => operation(controller.signal)), deadline]);
		} finally {
			clearTimeout(timer);
		}
	}
	let configPromise;
	function getConfig() {
		if (!configPromise) {
			const pending = bounded(async (signal) => {
				const response = await fetch("/app/backend.json", {
					credentials: "omit",
					cache: "no-store",
					redirect: "error",
					referrerPolicy: "no-referrer",
					signal
				});
				if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Trycord instance configuration is unavailable. Retry loading.");
				const config = await response.json();
				const primary = origin(config?.backendUrl);
				const candidates = [...new Set([primary, ...Array.isArray(config?.fallbackUrls) ? config.fallbackUrls.map(origin) : []].filter(Boolean))];
				if (!primary) throw new Error("The configured instance is invalid. Return to Trycord to check its Connection settings.");
				return {
					primary,
					candidates
				};
			}, CONFIG_DEADLINE_MS, "Trycord instance configuration did not respond within 6 seconds. Retry loading.");
			configPromise = pending;
			pending.catch(() => {
				if (configPromise === pending) configPromise = void 0;
			});
		}
		return configPromise;
	}
	function selectSession(config) {
		try {
			const saved = localStorage.getItem("trycord.backendUrl");
			const getToken = (base) => localStorage.getItem("trycord.token." + base);
			if (saved) {
				const base = origin(saved);
				if (!base) return null;
				const token = getToken(base);
				return token ? {
					base,
					token
				} : null;
			}
			const options = config.candidates.map((base) => ({
				base,
				token: getToken(base)
			})).filter((item) => item.token);
			return options.length === 1 ? options[0] : null;
		} catch {
			return null;
		}
	}
	async function resolveManagerSession() {
		try {
			const saved = localStorage.getItem("trycord.backendUrl");
			if (saved) {
				const base = origin(saved);
				if (!base) throw new Error("The selected instance address is invalid. Return to Connection settings.");
				const config = {
					primary: base,
					candidates: [base]
				};
				return {
					config,
					pin: selectSession(config)
				};
			}
		} catch (error) {
			if (error?.name === "SecurityError") throw new Error("Your browser is blocking access to the Trycord session. Open the app and sign in again.");
			throw error;
		}
		const config = await getConfig();
		return {
			config,
			pin: selectSession(config)
		};
	}
	function matches(config, pin) {
		const current = selectSession(config);
		return !!pin && current?.base === pin.base && current?.token === pin.token;
	}
	async function call(config, pin, method, path, body) {
		if (!pin || !matches(config, pin)) throw new Error("Your selected instance or session changed. Return to Trycord and reopen this page.");
		if (!/^\/api\/announcements(?:\/all|\/capabilities|\/[0-9a-f-]{36})?$/.test(path)) throw new Error("Unexpected announcement endpoint.");
		return bounded(async (signal) => {
			const headers = { Authorization: "Bearer " + pin.token };
			if (body !== void 0) headers["Content-Type"] = "application/json";
			const response = await fetch(pin.base + path, {
				method,
				headers,
				body: body === void 0 ? void 0 : JSON.stringify(body),
				credentials: "omit",
				cache: "no-store",
				redirect: "error",
				referrerPolicy: "no-referrer",
				signal
			});
			if (!matches(config, pin)) throw new Error("Your selected instance or session changed.");
			const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
			if (!matches(config, pin)) throw new Error("Your selected instance or session changed.");
			if (!response.ok) throw new Error(data?.error?.message || (response.status === 401 ? "Sign in again to continue." : response.status === 403 ? "Only platform administrators can manage announcements." : "The backend did not answer the announcement request."));
			if (!data) throw new Error("The backend did not return an announcement response.");
			return data;
		}, REQUEST_DEADLINE_MS, method === "GET" ? "The backend did not respond within 8 seconds. Retry loading." : "The backend did not confirm the change within 8 seconds. Reload the list before trying again.");
	}
	// announcement-runtime/manager-entry.js
	const root = document.getElementById("manager-root");
	const mobile = location.pathname.startsWith("/app/mobile/");
	const back = document.getElementById("manager-back");
	if (back) back.href = mobile ? "/app/mobile/admin" : "/app/admin";
	const status = document.getElementById("manager-target");
	const help = document.getElementById("manager-help");
	function say(text, kind = "loading") {
		if (status) {
			status.textContent = text;
			status.dataset.state = kind;
		}
		if (help) help.hidden = kind === "connected";
	}
	function theme() {
		try {
			const stored = localStorage.getItem("trycord.theme");
			document.documentElement.dataset.theme = stored === "light" ? "light" : "dark";
		} catch {}
	}
	theme();
	(async () => {
		if (!root || !status) return;
		say("Checking your selected Trycord instance…");
		try {
			const { config, pin } = await resolveManagerSession();
			if (!pin) throw new Error("Sign in to a single selected instance in Trycord first. If you have more than one session, choose the instance explicitly in Connection settings.");
			say("Contacting " + pin.base + "…");
			const api = "/api/announcements";
			let connected = false, invalidated = false;
			const verifySession = () => {
				if (!matches(config, pin)) {
					invalidated = true;
					root.replaceChildren();
					say("The instance or session changed. Return to Trycord and reopen the announcement manager.", "error");
				}
			};
			addEventListener("storage", verifySession);
			document.addEventListener("visibilitychange", verifySession);
			const host = document.createElement("div");
			root.append(host);
			await mountAnnouncementManager(host, {
				all: async () => {
					const result = await call(config, pin, "GET", api + "/all");
					connected = Array.isArray(result);
					return result;
				},
				capabilities: () => call(config, pin, "GET", api + "/capabilities"),
				create: (body) => call(config, pin, "POST", api, body),
				update: (id, body) => call(config, pin, "PATCH", api + "/" + encodeURIComponent(id), body),
				remove: (id) => call(config, pin, "DELETE", api + "/" + encodeURIComponent(id))
			}, { allowLegacy: true });
			verifySession();
			if (!invalidated) say("Instance: " + pin.base + " · pinned for this session", connected ? "connected" : "error");
		} catch (error) {
			say(String(error?.message || "Announcement manager unavailable. Retry loading."), "error");
		}
	})();
})();

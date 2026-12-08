
(function () {
    "use strict";

    const visitorKey = "dm_visitor_id";
    const sessionKey = "dm_session_context";
    const funnelKey = "dm_social_funnel";
    const sessionIdKey = "dm_session_id";
    const sessionActivityKey = "dm_session_last_activity";
    const funnelIdKey = "dm_funnel_id";
    const projectIdKey = "dm_project_id";
    const acquisitionKey = "dm_acquisition_context";
    const timeout = 30 * 60 * 1000;

    function uuid() {
        return crypto.randomUUID
            ? crypto.randomUUID()
            : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
                const r = Math.random() * 16 | 0;
                return (c === "x" ? r : (r & 3 | 8)).toString(16);
            });
    }

    function readJson(key) {
        try {
            return JSON.parse(localStorage.getItem(key));
        } catch {
            return null;
        }
    }

    function ensureIds() {
        let visitorId = localStorage.getItem(visitorKey);

        if (!visitorId) {
            visitorId = uuid();
            localStorage.setItem(visitorKey, visitorId);
        }

        const now = Date.now();
        let session = readJson(sessionKey);
        let funnel = readJson(funnelKey);

        const storedSessionId = localStorage.getItem(sessionIdKey);
        const storedActivity = Number(localStorage.getItem(sessionActivityKey));

        if (!session?.id && storedSessionId) {
            session = {
                id: storedSessionId,
                lastActivity: storedActivity || now
            };
        }

        if (!session?.id || now - session.lastActivity > timeout) {
            session = {
                id: uuid(),
                lastActivity: now
            };
        }

        session.lastActivity = now;

        localStorage.setItem(sessionKey, JSON.stringify(session));
        localStorage.setItem(sessionIdKey, session.id);
        localStorage.setItem(sessionActivityKey, String(now));

        let funnelId = funnel?.status !== "complete" ? funnel?.id : null;

        if (!funnelId) {
            funnelId = localStorage.getItem(funnelIdKey);
        }

        if (!funnelId || funnel?.status === "complete") {
            funnelId = uuid();
        }

        localStorage.setItem(funnelIdKey, funnelId);

        if (funnel?.status === "complete") {
            funnel = null;
        }

        localStorage.setItem(
            funnelKey,
            JSON.stringify({
                ...(funnel || {}),
                id: funnelId,
                status: "active"
            })
        );

        return {
            visitorId,
            sessionId: session.id,
            funnelId,
            projectId: funnel?.projectId || null
        };
    }

    const first = (query, names) =>
        names.map(name => query.get(name)).find(Boolean) || null;

    function getAcquisitionParams(query) {
        return {
            gclid: query.get("gclid"),
            gbraid: query.get("gbraid"),
            wbraid: query.get("wbraid"),

            utmSource: query.get("utm_source"),
            utmMedium: query.get("utm_medium"),
            utmCampaign: query.get("utm_campaign"),
            utmTerm: query.get("utm_term"),
            utmContent: query.get("utm_content"),

            dmSource: query.get("dm_source"),
            dmMedium: query.get("dm_medium"),
            dmCampaign: query.get("dm_campaign"),

            campaignId: first(query, ["campaignid", "campaign_id"]),
            adGroupId: first(query, ["adgroupid", "ad_group_id"]),
            adId: first(query, ["creative", "adid", "ad_id"]),
            keyword: query.get("keyword"),
            matchType: query.get("matchtype"),
            device: query.get("device"),
            network: query.get("network"),

            landingPage: location.pathname + location.search,
            referrer: document.referrer || null,
            capturedAt: new Date().toISOString()
        };
    }

    async function capture(base, landingVariant) {
        const ids = ensureIds();
        const query = new URLSearchParams(location.search);

        // Preserve the original acquisition context across navigation.
        let acquisition = readJson(acquisitionKey);

        if (!acquisition) {
            acquisition = getAcquisitionParams(query);

            localStorage.setItem(
                acquisitionKey,
                JSON.stringify(acquisition)
            );
        }

        const url =
            base.replace(/\/?$/, "/") +
            "api/CaptureSocialAcquisition";

        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                visitorId: ids.visitorId,
                sessionId: ids.sessionId,
                funnelId: ids.funnelId,

                ...acquisition,

                landingVariant:
                    landingVariant ||
                    query.get("landing_variant") ||
                    "social-default"
            })
        });

        if (!response.ok) {
            throw new Error("Acquisition capture failed.");
        }

        const result = await response.json();

        const funnel = readJson(funnelKey) || {};

        localStorage.setItem(
            funnelKey,
            JSON.stringify({
                ...funnel,
                id: result.funnelId || ids.funnelId,
                acquisitionId:
                    result.acquisitionId || funnel.acquisitionId,
                status: "active"
            })
        );

        localStorage.setItem(
            funnelIdKey,
            result.funnelId || ids.funnelId
        );

        return result;
    }

    async function createSocialProject(base) {
        const ids = ensureIds();

        const url =
            base.replace(/\/?$/, "/") +
            "api/CreateSocialProject";

        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(ids)
        });

        if (!response.ok) {
            throw new Error("Project creation failed.");
        }

        const result = await response.json();
        const funnel = readJson(funnelKey) || {};

        localStorage.setItem(
            funnelKey,
            JSON.stringify({
                ...funnel,
                id: result.funnelId || ids.funnelId,
                projectId: result.projectId,
                acquisitionId:
                    result.acquisitionId || funnel.acquisitionId,
                status: "active"
            })
        );

        localStorage.setItem(
            funnelIdKey,
            result.funnelId || ids.funnelId
        );

        if (result.projectId) {
            localStorage.setItem(projectIdKey, result.projectId);
        }

        return result;
    }

    function getContext() {
        return {
            ids: ensureIds(),
            acquisition: readJson(acquisitionKey),
            funnel: readJson(funnelKey)
        };
    }

    function markFunnelComplete() {
        const funnel = readJson(funnelKey);

        if (funnel) {
            funnel.status = "complete";
            localStorage.setItem(funnelKey, JSON.stringify(funnel));
        }

        localStorage.removeItem(funnelIdKey);
    }

    window.designModeAttribution = {
        ensureIds,
        capture,
        createSocialProject,
        getContext,
        markFunnelComplete
    };
})();

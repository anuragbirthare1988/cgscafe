(function () {
  const CGS_PERMISSIONS = [
    { key: "pos_access", label: "Access POS Screen", group: "Core POS" },
    { key: "pos_transactions", label: "Core POS Transactions (Orders, KOT, Billing & Receipts)", group: "Core POS" },
    { key: "menu_cost_access", label: "Access Menu, Recipes & Prep Matrix", group: "Menu & Kitchen" },
    { key: "view_cost_pricing", label: "View Cost, Price & Margins on Menu Matrix", group: "Menu & Kitchen" },
    { key: "waive_off", label: "Waive-Off Bill / Items", group: "Sensitive Actions" },
    { key: "refund", label: "Issue Refund", group: "Sensitive Actions" },
    { key: "replace", label: "Replace Settled Items", group: "Sensitive Actions" },
    { key: "edit_billing_rules", label: "Edit Taxes, Service Charge & UPI", group: "Admin & Controls" },
    { key: "view_analytics", label: "View Sales Analytics & Reports", group: "Admin & Controls" },
    { key: "manage_users", label: "Manage Staff Users & Roles", group: "Admin & Controls" }
  ];

  const ALL_PERM_KEYS = CGS_PERMISSIONS.map((p) => p.key);

  const CGS_ROLE_PRESETS = {
    cashier: [
      "pos_access",
      "pos_transactions"
    ],
    manager: [
      "pos_access",
      "pos_transactions",
      "menu_cost_access",
      "waive_off",
      "refund",
      "replace",
      "edit_billing_rules",
      "view_analytics"
    ],
    superuser: [...ALL_PERM_KEYS]
  };

  const PERMISSION_ALIASES = {
    issue_refund: "refund",
    replace_settled_items: "replace",
    edit_taxes_charges: "edit_billing_rules",
    view_reports: "view_analytics"
  };

  function canonicalPermKey(key) {
    return PERMISSION_ALIASES[key] || key;
  }

  function normalizePermissionList(rawPerms) {
    if (Array.isArray(rawPerms)) {
      return [...new Set(rawPerms.map(canonicalPermKey))];
    }
    if (rawPerms && typeof rawPerms === "object") {
      return Object.entries(rawPerms)
        .filter(([, enabled]) => Boolean(enabled))
        .map(([k]) => canonicalPermKey(k));
    }
    return [];
  }

  let cachedStaffProfile = null;

  function getClient() {
    return window.supabaseClient || (typeof supabaseClient !== "undefined" ? supabaseClient : null);
  }

  async function loadCurrentStaffProfile(forceRefresh = false) {
    if (cachedStaffProfile && !forceRefresh) {
      return cachedStaffProfile;
    }

    const client = getClient();
    if (!client?.auth || !client?.from) return null;

    const { data: authData, error: authErr } = await client.auth.getUser();
    if (authErr || !authData?.user) {
      cachedStaffProfile = null;
      return null;
    }

    const { data: profile, error: profErr } = await client
      .from("staff_profiles")
      .select("*")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (profErr || !profile) {
      cachedStaffProfile = null;
      return null;
    }

    cachedStaffProfile = {
      ...profile,
      permissions: normalizePermissionList(profile.permissions)
    };
    window.currentStaffProfile = cachedStaffProfile;
    return cachedStaffProfile;
  }

  function hasPermission(permKey, profileObj = null) {
    const profile = profileObj || cachedStaffProfile || window.currentStaffProfile;
    if (!profile || profile.is_active === false) return false;
    if (String(profile.role || "").toLowerCase() === "superuser") return true;

    const target = canonicalPermKey(permKey);
    const list = normalizePermissionList(profile.permissions);
    return list.includes(target);
  }

  window.CGS_PERMISSIONS = CGS_PERMISSIONS;
  window.CGS_ROLE_PRESETS = CGS_ROLE_PRESETS;
  window.loadCurrentStaffProfile = loadCurrentStaffProfile;
  window.hasPermission = hasPermission;
  window.canStaff = hasPermission;
})();
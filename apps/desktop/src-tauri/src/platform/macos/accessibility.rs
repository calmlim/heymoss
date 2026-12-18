use super::*;

#[cfg(target_os = "macos")]
fn is_useful_ax_role(role: &str) -> bool {
    matches!(
        role,
        "AXButton"
            | "AXLink"
            | "AXTextField"
            | "AXTextArea"
            | "AXSearchField"
            | "AXCheckBox"
            | "AXRadioButton"
            | "AXPopUpButton"
            | "AXMenuButton"
            | "AXMenuItem"
            | "AXTab"
            | "AXSlider"
            | "AXComboBox"
            | "AXDisclosureTriangle"
            | "AXStaticText"
            | "AXHeading"
            | "AXCell"
            | "AXRow"
    )
}

#[cfg(target_os = "macos")]
fn is_layout_passthrough_ax_role(role: &str) -> bool {
    matches!(
        role,
        "AXWindow"
            | "AXGroup"
            | "AXScrollArea"
            | "AXSplitGroup"
            | "AXTabGroup"
            | "AXToolbar"
            | "AXBrowser"
            | "AXSheet"
            | "AXUnknown"
            | "AXLayoutArea"
            | "AXLayoutItem"
            | "AXGenericElement"
            | "AXWebArea"
            | "AXList"
            | "AXOutline"
            | "AXTable"
            | "AXLandmarkMain"
            | "AXLandmarkNavigation"
            | "AXLandmarkBanner"
            | "AXLandmarkContentInfo"
            | "AXLandmarkSearch"
            | "AXLandmarkRegion"
            | "AXSection"
    )
}

#[cfg(target_os = "macos")]
fn is_likely_browser_app(app_name: &str) -> bool {
    let lower = canonicalize_macos_app_name(app_name).to_lowercase();
    lower.contains("chrome")
        || lower.contains("safari")
        || lower.contains("edge")
        || lower.contains("firefox")
        || lower.contains("arc")
        || lower.contains("brave")
}


#[cfg(target_os = "macos")]
impl AccessibilityProvider for MacOsPlatform {
    fn get_window_ui_tree(
        &self,
        target: &ExternalWindowRef,
        max_depth: u8,
    ) -> PlatformResult<UiTreeSnapshot> {
        use native_cg::*;

        if !has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }

        let pid = if target.pid > 0 {
            target.pid
        } else {
            let want_lower = target.app_name.trim().to_lowercase();
            let want_canon = canonicalize_macos_app_name(&target.app_name).to_lowercase();
            query_visible_cg_windows(16)
                .into_iter()
                .find(|w| {
                    let wl = w.app_name.to_lowercase();
                    let wc = canonicalize_macos_app_name(&w.app_name).to_lowercase();
                    wl == want_lower
                        || wl == want_canon
                        || wc == want_lower
                        || wc == want_canon
                        || wl.contains(&want_lower)
                        || wc.contains(&want_canon)
                })
                .and_then(|w| w.pid)
                .unwrap_or(0)
        };

        if pid == 0 {
            return Ok(UiTreeSnapshot {
                target_app: target.app_name.clone(),
                nodes: Vec::new(),
                web_text_excerpt: String::new(),
                display_id: "main".into(),
            });
        }

        let Some(app_elem) = OwnedCf::from_raw(unsafe { AXUIElementCreateApplication(pid as i32) })
        else {
            return Ok(UiTreeSnapshot {
                target_app: target.app_name.clone(),
                nodes: Vec::new(),
                web_text_excerpt: String::new(),
                display_id: "main".into(),
            });
        };

        // Unlock hidden Chromium / Electron / Chrome internal accessibility trees
        for attr in ["AXManualAccessibility", "AXEnhancedUserInterface"] {
            if let Some(attr_cf) = cf_str(attr) {
                unsafe {
                    let _ = AXUIElementSetAttributeValue(
                        app_elem.as_ptr(),
                        attr_cf.as_ptr(),
                        kCFBooleanTrue,
                    );
                }
            }
        }

        let root_window = ax_copy_attr(app_elem.as_ptr(), "AXFocusedWindow").or_else(|| {
            let wins = ax_copy_attr(app_elem.as_ptr(), "AXWindows")?;
            unsafe {
                if CFGetTypeID(wins.as_ptr()) != CFArrayGetTypeID()
                    || CFArrayGetCount(wins.as_ptr()) <= 0
                {
                    return None;
                }
                let first = CFArrayGetValueAtIndex(wins.as_ptr(), 0);
                OwnedCf::retain_borrowed(first)
            }
        });

        let Some(root) = root_window else {
            return Ok(UiTreeSnapshot {
                target_app: target.app_name.clone(),
                nodes: Vec::new(),
                web_text_excerpt: String::new(),
                display_id: "main".into(),
            });
        };

        // Resolve the actual display hosting this window (crucial for multi-monitor setups
        // where Chrome/apps sit on a secondary display with negative or offset global coords).
        let active_displays: Vec<DisplayBoundsInfo> = list_active_displays()
            .into_iter()
            .map(|(_, _, info)| info)
            .collect();
        let win_rect = match (
            ax_get_point(root.as_ptr(), "AXPosition"),
            ax_get_size(root.as_ptr(), "AXSize"),
        ) {
            (Some(p), Some(s)) if s.width >= 40.0 && s.height >= 40.0 => {
                Some(CGRect { origin: p, size: s })
            }
            _ => find_window_bounds_cg(pid, &target.app_name),
        };
        let target_display = win_rect
            .and_then(|r| {
                select_display_for_rect(
                    &active_displays,
                    r.origin.x,
                    r.origin.y,
                    r.size.width,
                    r.size.height,
                )
            })
            .or_else(|| active_displays.iter().find(|d| d.is_main).cloned())
            .unwrap_or_else(|| {
                let b = main_display_bounds();
                DisplayBoundsInfo {
                    display_id: "main".into(),
                    origin_x: b.origin.x,
                    origin_y: b.origin.y,
                    width: b.size.width.max(1.0),
                    height: b.size.height.max(1.0),
                    is_main: true,
                    scale_factor: 1.0,
                    physical_bounds: None,
                }
            });
        let disp_w = target_display.width.max(1.0);
        let disp_h = target_display.height.max(1.0);
        let target_display_id = target_display.display_id.clone();

        let depth_cap = max_depth.clamp(1, 20);
        let is_browser = is_likely_browser_app(&target.app_name);

        // Two-stage extraction:
        // 1) Chrome / native app shell BFS (capped at 70 shell controls when a web area
        //    is present so tab strips & bookmark bars never starve webpage controls).
        // 2) Dedicated document-order DFS inside `AXWebArea` so webpage URL, title,
        //    readable body text (deduplicated against repeated nav labels), and clickable
        //    in-page links/inputs are captured cleanly.
        const MAX_SHELL_VISITED: usize = 900;
        const MAX_WEB_VISITED: usize = 2600;
        const MAX_SHELL_NODES_BROWSER: usize = 55;
        const MAX_TOTAL_NODES: usize = 120;
        const MAX_WEB_TEXT_CHARS: usize = 4200;

        let read_node_label = |elem_ptr: *const c_void, role: &str| -> String {
            let base = ax_get_string(elem_ptr, "AXTitle")
                .or_else(|| ax_get_string(elem_ptr, "AXDescription"))
                .or_else(|| ax_get_string(elem_ptr, "AXPlaceholderValue"))
                .or_else(|| ax_get_string(elem_ptr, "AXValue"))
                .unwrap_or_default()
                .trim()
                .to_string();

            let is_input_role = matches!(
                role,
                "AXTextField" | "AXTextArea" | "AXSearchField" | "AXComboBox"
            );
            if is_input_role {
                let subrole = ax_get_string(elem_ptr, "AXSubrole").unwrap_or_default();
                if subrole != "AXSecureTextField" {
                    if let Some(val) = ax_get_string(elem_ptr, "AXValue") {
                        let clean_val: String = val.trim().chars().take(120).collect();
                        if !clean_val.is_empty() && clean_val != base && !base.contains(&clean_val)
                        {
                            if base.is_empty() {
                                return clean_val;
                            }
                            return format!("{base} [value: {clean_val}]");
                        }
                    }
                }
            }
            base
        };

        let try_push_node =
            |nodes: &mut Vec<UiTreeNode>, elem_ptr: *const c_void, role: &str, label: &str| {
                if nodes.len() >= MAX_TOTAL_NODES {
                    return;
                }
                let compact_label: String = label.chars().take(100).collect();
                let is_input_role = matches!(
                    role,
                    "AXTextField" | "AXTextArea" | "AXSearchField" | "AXComboBox"
                );
                if compact_label.is_empty() && !is_input_role {
                    return;
                }
                if let (Some(pos), Some(sz)) = (
                    ax_get_point(elem_ptr, "AXPosition"),
                    ax_get_size(elem_ptr, "AXSize"),
                ) {
                    if sz.width >= 4.0 && sz.height >= 4.0 {
                        let cx = pos.x + sz.width / 2.0;
                        let cy = pos.y + sz.height / 2.0;
                        let nx = (cx - target_display.origin_x) / disp_w;
                        let ny = (cy - target_display.origin_y) / disp_h;
                        if (-0.02..=1.02).contains(&nx) && (-0.02..=1.02).contains(&ny) {
                            nodes.push(UiTreeNode {
                                id: format!("ax-{}", nodes.len() + 1),
                                role: role.to_string(),
                                label: compact_label,
                                bounds: DisplayNormalizedCoord {
                                    display_id: target_display_id.clone(),
                                    nx: nx.clamp(0.0, 1.0),
                                    ny: ny.clamp(0.0, 1.0),
                                },
                            });
                        }
                    }
                }
            };

        let mut shell_nodes: Vec<UiTreeNode> = Vec::new();
        let mut web_areas: Vec<OwnedCf> = Vec::new();
        let shell_node_cap = if is_browser {
            MAX_SHELL_NODES_BROWSER
        } else {
            MAX_TOTAL_NODES
        };

        let scan_shell = |root_cf: OwnedCf,
                          shell_nodes: &mut Vec<UiTreeNode>,
                          web_areas: &mut Vec<OwnedCf>| {
            let mut queue: VecDeque<(OwnedCf, u8)> = VecDeque::new();
            queue.push_back((root_cf, 0));
            let mut visited = 0usize;

            while let Some((elem, depth)) = queue.pop_front() {
                if visited >= MAX_SHELL_VISITED {
                    break;
                }
                visited += 1;

                let role = ax_get_string(elem.as_ptr(), "AXRole").unwrap_or_default();
                if role == "AXWebArea" {
                    web_areas.push(elem);
                    continue;
                }

                if is_useful_ax_role(&role) && shell_nodes.len() < shell_node_cap {
                    let label = read_node_label(elem.as_ptr(), &role);
                    try_push_node(shell_nodes, elem.as_ptr(), &role, &label);
                }

                let next_depth = if is_layout_passthrough_ax_role(&role) {
                    depth
                } else {
                    depth.saturating_add(1)
                };

                if depth < depth_cap {
                    if let Some(children) = ax_copy_attr(elem.as_ptr(), "AXChildren") {
                        unsafe {
                            if CFGetTypeID(children.as_ptr()) == CFArrayGetTypeID() {
                                let count = CFArrayGetCount(children.as_ptr()).min(80);
                                let ax_type = AXUIElementGetTypeID();
                                for idx in 0..count {
                                    let child = CFArrayGetValueAtIndex(children.as_ptr(), idx);
                                    if !child.is_null() && CFGetTypeID(child) == ax_type {
                                        if let Some(retained) = OwnedCf::retain_borrowed(child) {
                                            queue.push_back((retained, next_depth));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        };

        // Keep a retained handle to `root` in case Chromium needs a brief warm-up retry
        // right after enabling `AXManualAccessibility`.
        let root_retry = if is_browser {
            OwnedCf::retain_borrowed(root.as_ptr())
        } else {
            None
        };
        scan_shell(root, &mut shell_nodes, &mut web_areas);

        if is_browser && web_areas.is_empty() {
            if let Some(retry_root) = root_retry {
                thread::sleep(Duration::from_millis(75));
                shell_nodes.clear();
                scan_shell(retry_root, &mut shell_nodes, &mut web_areas);
            }
        }

        let mut nodes = shell_nodes;
        let mut web_text_parts: Vec<String> = Vec::new();
        let mut web_text_chars: usize = 0;
        let mut seen_short_snippets: HashSet<String> = HashSet::new();

        // Stage 2: Document-order DFS traversal of each discovered `AXWebArea`
        for area in web_areas.into_iter().take(2) {
            if let Some(page_title) = ax_get_string(area.as_ptr(), "AXTitle") {
                let line = format!(
                    "Page Title: {}",
                    page_title.chars().take(180).collect::<String>()
                );
                web_text_chars += line.chars().count();
                web_text_parts.push(line);
            }
            if let Some(page_url) = ax_get_url(area.as_ptr(), "AXURL") {
                let line = format!(
                    "Page URL: {}",
                    page_url.chars().take(260).collect::<String>()
                );
                web_text_chars += line.chars().count();
                web_text_parts.push(line);
            }

            let mut stack: Vec<(OwnedCf, u8)> = vec![(area, 0)];
            let mut web_visited = 0usize;

            while let Some((elem, depth)) = stack.pop() {
                if web_visited >= MAX_WEB_VISITED
                    || (nodes.len() >= MAX_TOTAL_NODES && web_text_chars >= MAX_WEB_TEXT_CHARS)
                {
                    break;
                }
                web_visited += 1;

                let role = ax_get_string(elem.as_ptr(), "AXRole").unwrap_or_default();
                if is_useful_ax_role(&role) {
                    let label = read_node_label(elem.as_ptr(), &role);

                    // Collect clean, deduplicated readable text in natural top-to-bottom order
                    if web_text_chars < MAX_WEB_TEXT_CHARS
                        && matches!(role.as_str(), "AXStaticText" | "AXHeading" | "AXLink")
                        && label.chars().count() >= 2
                    {
                        let snippet: String = label
                            .split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" ")
                            .chars()
                            .take(280)
                            .collect();
                        let dedup_ok = if snippet.chars().count() <= 36 {
                            seen_short_snippets.insert(snippet.clone())
                        } else {
                            web_text_parts.last().map(String::as_str) != Some(snippet.as_str())
                        };
                        if !snippet.is_empty() && dedup_ok {
                            web_text_chars += snippet.chars().count();
                            web_text_parts.push(snippet);
                        }
                    }

                    // Prioritize interactive controls inside the webpage (links, buttons, inputs)
                    let is_interactive_web_role = matches!(
                        role.as_str(),
                        "AXLink"
                            | "AXButton"
                            | "AXTextField"
                            | "AXTextArea"
                            | "AXSearchField"
                            | "AXComboBox"
                            | "AXCheckBox"
                            | "AXRadioButton"
                            | "AXPopUpButton"
                            | "AXTab"
                    );
                    if is_interactive_web_role {
                        try_push_node(&mut nodes, elem.as_ptr(), &role, &label);
                    }
                }

                let next_depth = if is_layout_passthrough_ax_role(&role) {
                    depth
                } else {
                    depth.saturating_add(1)
                };

                if depth < depth_cap {
                    if let Some(children) = ax_copy_attr(elem.as_ptr(), "AXChildren") {
                        unsafe {
                            if CFGetTypeID(children.as_ptr()) == CFArrayGetTypeID() {
                                let count = CFArrayGetCount(children.as_ptr()).min(96);
                                let ax_type = AXUIElementGetTypeID();
                                // Push in reverse so `stack.pop()` visits in natural document order
                                for idx in (0..count).rev() {
                                    let child = CFArrayGetValueAtIndex(children.as_ptr(), idx);
                                    if !child.is_null() && CFGetTypeID(child) == ax_type {
                                        if let Some(retained) = OwnedCf::retain_borrowed(child) {
                                            stack.push((retained, next_depth));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        Ok(UiTreeSnapshot {
            target_app: target.app_name.clone(),
            nodes,
            web_text_excerpt: web_text_parts.join("\n"),
            display_id: target_display_id,
        })
    }
}


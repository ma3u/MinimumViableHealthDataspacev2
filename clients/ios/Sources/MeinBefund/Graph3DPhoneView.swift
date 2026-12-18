/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import HealthGraph
import SwiftUI
import WebKit

/// The health graph on this iPhone in 3D: the same page Klarbefund for Mac shows
/// (relate-hackathon-team `scripts/graph3d.html`), built by the same HealthGraph function
/// (`graph3DPage`) from the graph on this phone, with a phone layout: the graph full screen,
/// the risk overview and a tapped node's details in a sheet at the bottom.
///
/// Everything is in the app bundle (`Graph3D/`): the page, and 3d-force-graph 1.80.1 (MIT,
/// three.js inside), byte for byte the npm package's `dist/3d-force-graph.min.js`. Nothing is
/// loaded from the network, and the page keeps nothing on disk. Links to a paper or PubMed open
/// in Safari.
struct Graph3DPhoneView: View {
  @State private var web: WKWebView?

  var body: some View {
    Graph3DWeb(web: $web)
      .ignoresSafeArea(edges: .bottom)
      .background(Color(red: 0.055, green: 0.067, blue: 0.086))
      .navigationTitle("Your health graph")
      .navigationBarTitleDisplayMode(.inline)
      .toolbarColorScheme(.dark, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .primaryAction) {
          Button {
            web?.evaluateJavaScript("setStage(0)")
          } label: {
            Label("Overview", systemImage: "scope")
          }
          .accessibilityIdentifier("graph3d-overview")
        }
      }
  }
}

private struct Graph3DWeb: UIViewRepresentable {
  @Binding var web: WKWebView?

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()  // nothing of the page is kept on disk
    let view = WKWebView(frame: .zero, configuration: config)
    view.isOpaque = false
    view.backgroundColor = UIColor(red: 0.055, green: 0.067, blue: 0.086, alpha: 1)
    view.scrollView.isScrollEnabled = false
    view.navigationDelegate = context.coordinator
    view.uiDelegate = context.coordinator
    view.accessibilityIdentifier = "graph3d-web"
    Task.detached(priority: .userInitiated) {
      let html = Self.page()
      await MainActor.run {
        view.loadHTMLString(html, baseURL: Self.base)
      }
    }
    DispatchQueue.main.async { web = view }
    return view
  }

  func updateUIView(_ view: WKWebView, context: Context) {}

  /// The bundle folder the page's library loads from; in a German app with `?lang=de`, which the
  /// page reads to speak German (data from the graph keeps its own words).
  static var base: URL? {
    guard let folder = Bundle.main.resourceURL else { return nil }
    guard Bundle.main.preferredLocalizations.first == "de" else { return folder }
    return URL(string: folder.absoluteString + "?lang=de") ?? folder
  }

  /// The page: the bundled template filled from the graph on this iPhone, the library from the bundle.
  nonisolated static func page() -> String {
    guard let url = Bundle.main.url(forResource: "graph3d", withExtension: "html"),
      let template = try? String(contentsOf: url, encoding: .utf8)
    else { return message(String(localized: "The 3D view is missing from this build of Klarbefund.")) }
    guard FileManager.default.fileExists(atPath: OnDeviceGraph.storeURL.path) else {
      return message(String(localized: "Switch on the graph on this iPhone first."))
    }
    do {
      let day = ISO8601DateFormatter.string(from: Date(), timeZone: .current, formatOptions: [.withFullDate])
      let store = try HealthStore(path: OnDeviceGraph.storeURL.path, readOnly: true)
      return phone(try store.graph3DPage(template: template, today: day))
    } catch {
      return message(String(localized: "Klarbefund could not read the graph on this iPhone: \(String(describing: error))"))
    }
  }

  /// The Mac's page, for a phone: the library from the bundle instead of jsDelivr, and a layout
  /// with the graph full screen and the panel that matters as a sheet at the bottom.
  nonisolated static func phone(_ html: String) -> String {
    html
      .replacingOccurrences(
        of: "https://cdn.jsdelivr.net/npm/3d-force-graph@1.80.1/dist/3d-force-graph.min.js",
        with: "3d-force-graph.min.js")
      .replacingOccurrences(of: "<head>", with: "<head>" + csp)
      .replacingOccurrences(of: "</head>", with: phoneStyle + "</head>")
      .replacingOccurrences(of: "</body>", with: phoneScript + "</body>")
  }

  /// After the page's own script: frame the graph above the bottom sheet (the page knows only side
  /// panels), label only the six risks in the overview (every value would cover a phone's screen),
  /// and frame again when the sheet opens or closes.
  static let phoneScript = """
    <script>
    (function () {
      window.freeArea = function () {
        const W = innerWidth, H = innerHeight, det = document.getElementById("detail");
        const open = det && getComputedStyle(det).display !== "none";
        const B = open ? det.getBoundingClientRect().top - 10 : H - 16;
        return { L: 8, R: W - 8, T: 8, B: Math.max(B, 180) };
      };
      const build = window.buildLabels;
      // The overview names the six risks; a drill-down the node in focus, your values and the scores.
      // Studies, guidelines and codes keep their colour and are named in the sheet when tapped.
      window.buildLabels = function (nodes) {
        build(nodes);
        const top = drill[drill.length - 1];
        labelled = labelled.filter(([n, d]) => {
          const keep = !top ? n.g === "HealthRisk"
            : n === top || n.g === "HealthRisk" || n.g === "RiskScore" || (n.g === "Lab value" && (n.cur || n.out));
          if (!keep) d.remove();
          return keep;
        });
      };
      const det = document.getElementById("detail");
      let shown = null;
      new MutationObserver(() => {
        const now = getComputedStyle(det).display !== "none";
        if (now !== shown) { shown = now; setTimeout(() => fitView(500), 50); }
      }).observe(det, { attributes: true, attributeFilter: ["style", "class"] });
      setTimeout(() => { buildLabels(Graph.graphData().nodes); fitView(0); }, 400);
    })();
    </script>
    """

  /// The page may run its own scripts and the bundled library, and nothing else: no request of any
  /// kind, so the graph the page holds cannot leave the phone even through a field that went unescaped.
  static let csp = """
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src file: 'unsafe-inline'; \
    style-src 'unsafe-inline'; img-src data: blob:; font-src data:; worker-src blob:; connect-src 'none'; \
    base-uri 'none'; form-action 'none'">
    """

  static let phoneStyle = """
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
    <style id="phone">
      #side, #caption, #history { display: none !important; }
      #detail { top: auto !important; left: 10px !important; right: 10px !important; bottom: 14px !important;
        width: auto !important; max-height: 36% !important; border-radius: 18px !important;
        padding: 12px 14px !important; font-size: 13px; }
      #detail h3 { font-size: 15px !important; }
      #labels div { font-size: 11px !important; }
      .scene-nav-info, .scene-tooltip, .float-tooltip-kap { display: none !important; }
      body { -webkit-user-select: none; -webkit-touch-callout: none; }
    </style>
    """

  nonisolated static func message(_ text: String) -> String {
    let safe = text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
    return "<html><head><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"></head>"
      + "<body style=\"background:#0e1116;color:#e8e6df;font:16px -apple-system;padding:28px\">\(safe)</body></html>"
  }

  final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
    /// The page never navigates away; an https link (a paper, PubMed, a guideline) opens in Safari.
    func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
      if action.navigationType == .linkActivated, let url = action.request.url {
        if url.scheme == "https" { UIApplication.shared.open(url) }
        decisionHandler(.cancel)
        return
      }
      // The page itself (loaded from the bundle) and nothing else: no script can move it elsewhere.
      let scheme = action.request.url?.scheme
      decisionHandler(scheme == "file" || scheme == "about" ? .allow : .cancel)
    }

    func webView(
      _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
      for action: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
      if let url = action.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
      return nil
    }
  }
}

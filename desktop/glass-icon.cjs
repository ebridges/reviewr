// Compile build/AppIcon.icon (made for Icon Composer) into the packaged app, so macOS 26
// and later show reviewr's Liquid Glass icon with its default, dark, clear and tinted
// appearances. Called from the afterPack hook, before the app is signed.
//
// electron-builder 25 can't do this itself. Xcode 26's actool turns the .icon bundle into
// Assets.car, and Info.plist's CFBundleIconName points macOS at it. Without Xcode 26 the
// step is skipped with a warning, and the app keeps icon.icns (the flat icon) everywhere.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SOURCE = path.join(__dirname, "build", "AppIcon.icon");
const NAME = "AppIcon";

exports.addGlassIcon = function addGlassIcon(app) {
  if (!fs.existsSync(SOURCE)) return;
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "reviewr-icon-"));
  try {
    try {
      execFileSync("xcrun", [
        "actool", SOURCE,
        "--compile", out,
        "--output-format", "human-readable-text", "--errors", "--warnings",
        "--output-partial-info-plist", path.join(out, "partial.plist"),
        "--app-icon", NAME, "--include-all-app-icons",
        "--enable-on-demand-resources", "NO",
        "--development-region", "en",
        "--target-device", "mac", "--platform", "macosx",
        "--minimum-deployment-target", "11.0",
      ], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
    } catch (err) {
      const said = `${err.stdout ?? ""}${err.stderr ?? ""}`.trim();
      const hint = /unable to find utility|not a developer tool|xcode-select/i.test(said)
        ? "xcrun can't find actool: point xcode-select at Xcode (sudo xcode-select -s /Applications/Xcode.app)."
        : "actool needs Xcode 26 or later; see its output above.";
      if (said) console.warn(said);
      console.warn(`glass icon: actool failed; keeping icon.icns only. ${hint}`);
      return;
    }
    const car = path.join(out, "Assets.car");
    if (!fs.existsSync(car)) {
      console.warn("glass icon: actool made no Assets.car; keeping icon.icns only. It needs Xcode 26 or later.");
      return;
    }
    fs.copyFileSync(car, path.join(app, "Contents", "Resources", "Assets.car"));
    execFileSync("plutil", ["-replace", "CFBundleIconName", "-string", NAME, path.join(app, "Contents", "Info.plist")]);
    console.log("glass icon: added Assets.car and CFBundleIconName");
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
};

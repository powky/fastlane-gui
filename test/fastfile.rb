# The real recipes/fastlane/Fastfile, with stand-ins for what fastlane brings (sh, UI, the lanes) and for `npx expo
# prebuild --clean`, which deletes the native folder and makes it again. fastfile.test.mjs runs it.
require "fileutils"
require "json"
require "tmpdir"

ROOT = File.expand_path("..", __dir__)
BOX = File.realpath(Dir.mktmpdir("fg-fastfile-"))
at_exit { FileUtils.rm_rf(BOX) }

module UI
  def self.success(text); end

  def self.important(text); end

  def self.message(text); end

  def self.user_error!(text)
    raise text
  end
end

def opt_out_usage; end

def skip_docs; end

def import(*); end

def platform(*); end

def cocoapods(**); end

def sh(*command)
  system(*command, out: File::NULL) || raise("failed: #{command.join(' ')}")
end
[].respond_to?(:filter_map) || (class Array; def filter_map; map { |x| yield x }.select(&:itself); end; end)
eval(File.read(File.join(ROOT, "recipes/fastlane/Fastfile"), encoding: "UTF-8"), TOPLEVEL_BINDING, File.join(ROOT, "recipes/fastlane/Fastfile"))

def app(name, files, node_modules: true, **more)
  folder = File.join(BOX, name)
  { "package.json" => JSON.pretty_generate("name" => name, "scripts" => { "android" => "expo start" }), ".gitignore" => "node_modules\n/ios\n/android\n" }.merge(files).each do |path, text|
    FileUtils.mkdir_p(File.dirname(File.join(folder, path)))
    File.binwrite(File.join(folder, path), text)
  end
  FileUtils.mkdir_p(File.join(folder, "node_modules")) if node_modules
  system("git", "init", "-q", folder)
  @signing = nil
  @settings = { "folder" => folder, "kind" => "expo", "language" => "en", "android" => { "root" => "android", "module" => "app" }, "tags" => [], "app" => "x", "output" => File.join(BOX, "out"), "rescue" => File.join(BOX, "rescued") }.merge(more.transform_keys(&:to_s))
  folder
end

def check(what, good)
  puts "#{good ? 'ok' : 'not ok'} #{what}"
  @bad = true unless good
end

FileUtils.mkdir_p(File.join(BOX, "bin"))
File.write(File.join(BOX, "bin/npx"), <<~SH)
  #!/bin/sh
  rm -rf android && mkdir -p android/app && echo '// made again' > android/build.gradle && echo new > android/app/debug.keystore
  sed 's/expo start/expo run:android/' package.json > package.new && mv package.new package.json
  [ -e fails ] && rm -rf android && exit 1
  [ -e stuck ] && sleep 20
  sleep 1
SH
File.chmod(0o755, File.join(BOX, "bin/npx"))
ENV["PATH"] = "#{BOX}/bin:#{ENV['PATH']}"

keys = { "android/key.properties" => "storeFile=upload-keystore.jks\nstorePassword=x\nkeyAlias=upload\n", "android/app/upload-keystore.jks" => "the only copy", "android/app/debug.keystore" => "old", "android/build.gradle" => "// old" }
[false, true].each do |keep|
  folder = app("signed-#{keep}", keys, signing: File.join(BOX, "signed-#{keep}/android/key.properties"), keepNative: keep)
  File.chmod(0o400, File.join(folder, "android/app/upload-keystore.jks"))
  expo_prebuild("android")
  check("prebuild gives back the key that signs (keepNative: #{keep})", File.read(File.join(folder, "android/app/upload-keystore.jks")) == "the only copy" && File.read(File.join(folder, "android/key.properties")).include?("storeFile"))
  check("what prebuild makes stays as it makes it", File.read(File.join(folder, "android/build.gradle")).include?("made again") && File.read(File.join(folder, "android/app/debug.keystore")) == "new\n")
  check("package.json is as it was", JSON.parse(File.read(File.join(folder, "package.json")))["scripts"]["android"] == "expo start")
  check("nothing is left apart", Dir.glob(File.join(BOX, "rescued/*")).empty?)
end

folder = app("fails", keys.merge("fails" => ""), signing: File.join(BOX, "fails/android/key.properties"))
begin
  expo_prebuild("android")
rescue StandardError
  check("also when prebuild fails with the folder already deleted", File.read(File.join(folder, "android/app/upload-keystore.jks")) == "the only copy")
end

# Killed in the middle, without time to put anything back, and built again before the agent does.
folder = app("killed", keys.merge("stuck" => ""), signing: File.join(BOX, "killed/android/key.properties"))
child = fork { at_exit { exit! }; expo_prebuild("android") }
sleep 0.1 until File.exist?(File.join(folder, "android/build.gradle")) && File.read(File.join(folder, "android/build.gradle")).include?("made again")
Process.kill("KILL", child)
Process.wait(child)
system("pkill", "-f", File.join(BOX, "bin/npx"))
FileUtils.rm(File.join(folder, "stuck"))
check("a build that is killed leaves the key apart", !File.exist?(File.join(folder, "android/app/upload-keystore.jks")) && Dir.glob(File.join(BOX, "rescued/*/files/app/upload-keystore.jks")).any?)
@signing = nil
expo_prebuild("android")
check("and the next one puts it back before anything else", File.read(File.join(folder, "android/app/upload-keystore.jks")) == "the only copy" && Dir.glob(File.join(BOX, "rescued/*")).empty?)

# The keys that the app says it uses, whatever they are called and however they are reached.
folder = app("disk/named", { "android/release.conf" => "storeFile=release-key\nstorePassword=x\nkeyAlias=upload\n", "android/release-key" => "no extension", "android/play-account.json" => "{}", "elsewhere.jks" => "far" })
File.symlink("../elsewhere.jks", File.join(folder, "android/linked.jks"))
File.symlink(File.join(BOX, "disk"), File.join(BOX, "dev"))
@settings = settings.merge("folder" => File.join(BOX, "dev/named"), "signing" => File.join(BOX, "disk/named/android/release.conf"), "google" => { "key" => File.join(folder, "android/play-account.json") })
expo_prebuild("android")
check("a key with a name of its own, reached through a link", File.read(File.join(folder, "android/release-key")) == "no extension" && File.file?(File.join(folder, "android/release.conf")))
check("the key of the store account", File.file?(File.join(folder, "android/play-account.json")))
check("a link goes back as a link", File.symlink?(File.join(folder, "android/linked.jks")) && File.read(File.join(folder, "android/linked.jks")) == "far")

folder = app("edited", {})
editor = Thread.new { sleep 0.5; File.write(File.join(folder, "package.json"), JSON.pretty_generate("name" => "edited", "dependencies" => { "mine" => "1" })) }
expo_prebuild("android")
editor.join
check("what somebody saves in package.json in the meantime stays", File.read(File.join(folder, "package.json")).include?("mine"))

app("hoisted", {}, node_modules: false)
expo_prebuild("android")
check("an app of a monorepo without node_modules of its own", File.file?(project("android/build.gradle")))

folder = app("plist", { "Info.plist" => "<key>CFBundleVersion</key><string>7</string>" }, kind: "xcode")
PLIST = File.join(folder, "Info.plist")
def info_plist; PLIST; end
def get_info_plist_value(path:, key:); File.read(path)[%r{#{key}</key><string>([^<]+)}, 1]; end
def set_info_plist_value(path:, key:, value:); File.write(path, File.read(path).sub(%r{(#{key}</key><string>)[^<]+}, "\\1#{value}")); end
with_build_number(8) { check("the build number goes in Info.plist", File.read(PLIST).include?("<string>8<")) }
check("and comes out of it", File.read(PLIST).include?("<string>7<"))
with_build_number(8) { File.write(PLIST, "#{File.read(PLIST)}<key>Mine</key>") }
check("what somebody saves there in the meantime stays", File.read(PLIST).include?("Mine"))

# Several bundles and nobody said which flavor: the newest isn't for sure the one that was wanted.
folder = app("flavors", {}, kind: "android", android: { "root" => ".", "module" => "app" })
%w[productionRelease stagingRelease].each do |name|
  FileUtils.mkdir_p(File.join(folder, "app/build/outputs/bundle", name))
  File.write(File.join(folder, "app/build/outputs/bundle", name, "app.aab"), name)
end
check("with several flavors and none chosen it stops", begin; built("aab"); false; rescue StandardError => e; e.message.include?("bundle/productionRelease, bundle/stagingRelease"); end)
@settings = settings.merge("flavor" => "production")
check("with one chosen it takes that one", File.read(built("aab")) == "productionRelease")

# Why it stops goes to the panel in both languages, whatever the one of this Mac.
@settings = settings.merge("result" => File.join(BOX, "result.json"))
begin
  stop!("It can't be.", "No puede ser.")
rescue StandardError => e
  check("why it stops is left for the panel, in both languages", e.message == "It can't be." && JSON.parse(File.read(settings["result"])) == { "problem" => { "en" => "It can't be.", "es" => "No puede ser." } })
end

ENV["GRADLE_USER_HOME"] = File.join(BOX, "gradle")
waiting = File.join(BOX, "gradle/init.d/fastlane-gui.gradle")
with_init_script { check("while Flutter builds, Gradle finds the script that signs", File.read(waiting).include?("FASTLANE_GUI_STORE_FILE")) }
check("and then it is gone", !File.exist?(waiting))

exit(@bad ? 1 : 0)

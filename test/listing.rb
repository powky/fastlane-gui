# The real lanes of recipes/fastlane/Listing, with stand-ins for the clients that fastlane brings of each store: they keep
# in memory what a store would have, and write down what was asked of them. listing-lanes.test.mjs runs it.
require "digest"
require "fileutils"
require "json"
require "tmpdir"

ROOT = File.expand_path("..", __dir__)
BOX = File.realpath(Dir.mktmpdir("fg-listing-"))
at_exit { FileUtils.rm_rf(BOX) }
SAID = []

module UI
  %i[success important message].each { |name| define_singleton_method(name) { |text| SAID << text } }

  def self.user_error!(text)
    raise text
  end
end

LANES = {}
def opt_out_usage; end

def skip_docs; end

def desc(*); end

def platform(name)
  @platform = name
  yield
end

def lane(name, &block)
  LANES["#{@platform} #{name}"] = block
end

def import(name)
  eval(File.read(File.join(ROOT, "recipes/fastlane", name), encoding: "UTF-8"), TOPLEVEL_BINDING, name)
end

# The lanes ask for the libraries of fastlane by their name: here they are empty.
FileUtils.mkdir_p(File.join(BOX, "lib"))
File.write(File.join(BOX, "lib/supply.rb"), "")
$LOAD_PATH.unshift(File.join(BOX, "lib"))

module FastlaneCore
  module Configuration
    def self.create(_, values)
      values
    end
  end
end

# ── Google Play ──────────────────────────────────────────────────────────────────────────────────────────────────────

class GoogleError < StandardError
  attr_reader :body

  def initialize(message, body = nil)
    super(message)
    @body = body
  end
end

module Supply
  IMAGES_TYPES = %w[featureGraphic icon tvBanner].freeze
  class << self
    attr_accessor :config
  end
  module Options
    def self.available_options; end
  end
  Image = Struct.new(:id, :sha256)
  Edit = Struct.new(:id)

  class Listing
    attr_accessor :title, :short_description, :full_description, :video
    attr_reader :language

    def initialize(client, language, texts)
      @client = client
      @language = language
      (texts || {}).each { |name, value| send("#{name}=", value) }
    end

    def save
      @client.draft["texts"][language] = { "title" => title, "short_description" => short_description, "full_description" => full_description, "video" => video }
      CALLS << "save #{language}"
    end
  end

  # What the API takes: nothing of it is in the store until it is committed.
  class Api
    def commit_edit(app, id, changes_in_review_behavior: nil, changes_not_sent_for_review: nil)
      CALLS << "commit #{changes_in_review_behavior} #{changes_not_sent_for_review}".strip
      raise GoogleError.new("FAILED_PRECONDITION", '{"error":{"message":"You already have changes in review. Cancel this review or wait"}}') if GOOGLE["reviewing"]
      raise GoogleError.new("badRequest: Changes cannot be sent for review automatically. Please set the query parameter changesNotSentForReview to true") if GOOGLE["by_hand"] && !changes_not_sent_for_review
      raise GoogleError.new("Invalid request", '{"error":{"message":"This edit has already been successfully committed, please create a new Edit."}}') if GOOGLE.delete("late") && GOOGLE.merge!(JSON.parse(JSON.generate(DRAFT)))
      raise GoogleError.new("Invalid request", JSON.generate("error" => { "message" => GOOGLE["declares"] })) if GOOGLE["declares"]
      raise "another app: #{app} #{id}" unless app == "com.example.trail"
      GOOGLE.merge!(JSON.parse(JSON.generate(DRAFT)))
    end
  end

  class Client
    attr_accessor :current_edit, :current_package_name

    def self.make_from_config
      new
    end

    def draft
      DRAFT
    end

    def client
      @client ||= Api.new
    end

    def begin_edit(package_name:)
      raise GoogleError.new("Google Api Error: PERMISSION_DENIED: The caller does not have permission") if GOOGLE["closed"]
      raise "another app" unless package_name == Supply.config[:package_name]
      DRAFT.replace(JSON.parse(JSON.generate(GOOGLE)))
      @current_edit, @current_package_name = Edit.new("draft"), package_name
    end

    def abort_current_edit
      raise "there is no draft" unless current_edit
      CALLS << "abort"
      @current_edit = nil
    end

    def listing_for_language(language)
      Listing.new(self, language, DRAFT["texts"][language])
    end

    def fetch_images(image_type:, language:)
      raise "there is no #{language}" unless DRAFT["texts"][language]
      (DRAFT["pictures"]["#{language} #{image_type}"] || []).each_with_index.map { |print, i| Image.new("#{image_type}-#{i}-#{print[0, 6]}", print) }
    end

    def clear_screenshot(image_type:, language:, image_id:)
      list = DRAFT["pictures"]["#{language} #{image_type}"]
      list.delete_at(list.index { |print| image_id.end_with?(print[0, 6]) })
      CALLS << "delete #{image_type}"
    end

    def upload_image(image_path:, image_type:, language:)
      raise GoogleError.new("Google Api Error: badRequest: the picture is wrong") if File.read(image_path).include?("wrong")
      list = (DRAFT["pictures"]["#{language} #{image_type}"] ||= [])
      list.clear if IMAGES_TYPES.include?(image_type)
      list << Digest::SHA256.file(image_path).hexdigest
      CALLS << "upload #{image_type}"
    end
  end
end
CALLS = []
GOOGLE = {}
DRAFT = {}

# ── App Store ────────────────────────────────────────────────────────────────────────────────────────────────────────

APPLE = {}
module Spaceship
  class ConnectAPI
    Answer = Struct.new(:to_models)
    module Named
      def initialize(**values)
        values.each { |name, value| send("#{name}=", value) }
      end

      def change(attributes)
        raise StandardError, "An exception has occurred for locale: en-US.\nError: This request is forbidden for security reasons - #{APPLE[:closed]}" if APPLE[:closed]
        raise StandardError, "An exception has occurred for locale: #{locale}.\nError: The field '#{attributes.keys.first}' can not be modified in the current state" if APPLE[:locked]&.include?(self)
        # 409 ENTITY_ERROR.ATTRIBUTE.INVALID.INVALID_CHARACTERS
        odd = attributes.values.compact.join[/\p{Emoji_Presentation}/]
        raise StandardError, "An exception has occurred for locale: #{locale}.\nError: An attribute value has invalid characters. - Description can't contain the following character(s): #{odd}." if odd
        names = { "privacyPolicyUrl" => "privacy_policy_url", "promotionalText" => "promotional_text", "supportUrl" => "support_url", "marketingUrl" => "marketing_url" }
        attributes.each { |name, value| send("#{names.fetch(name, name)}=", value) }
        CALLS << "#{self.class.name.split('::').last.downcase} #{locale}: #{attributes.keys.join(' ')}"
        self
      end
      alias update_with change
    end

    class Shot
      attr_accessor :id, :file_name, :source_file_checksum, :state

      def initialize(id, name, print, state = "COMPLETE")
        @id, @file_name, @source_file_checksum, @state = id, name, print, state
      end

      def complete?
        state == "COMPLETE"
      end

      def error?
        state == "FAILED"
      end

      def error_messages
        ["IMAGE_INCORRECT_DIMENSIONS"]
      end
    end

    class AppScreenshotSet
      attr_accessor :id, :screenshot_display_type, :app_screenshots, :place

      def initialize(place, kind, shots = [])
        @place, @screenshot_display_type, @app_screenshots, @id = place, kind, shots, object_id.to_s
      end

      def self.get(app_screenshot_set_id:)
        APPLE[:versions].flat_map(&:places).flat_map(&:sets).find { |one| one.id == app_screenshot_set_id }
      end

      def upload_screenshot(path:, wait_for_processing:)
        raise "too many" if app_screenshots.length >= 10
        CALLS << "upload #{File.basename(path)}"
        shot = Shot.new("new-#{CALLS.length}", File.basename(path), Digest::MD5.file(path).hexdigest, File.read(path).include?("wrong") ? "FAILED" : "COMPLETE")
        app_screenshots << shot
        shot
      end

      def reorder_screenshots(app_screenshot_ids:)
        raise "not the same ones" unless app_screenshot_ids.sort == app_screenshots.map(&:id).sort
        CALLS << "reorder #{place.locale} #{screenshot_display_type}"
        self.app_screenshots = app_screenshot_ids.map { |id| app_screenshots.find { |one| one.id == id } }
      end

      def delete!
        CALLS << "delete set"
        place.sets.delete(self)
      end
    end

    class Page
      include Named
      attr_accessor :locale, :description, :keywords, :promotional_text, :support_url, :marketing_url, :sets

      def update(attributes:)
        change(attributes)
      end

      def get_app_screenshot_sets
        self.sets ||= []
      end

      def create_app_screenshot_set(attributes:)
        get_app_screenshot_sets << AppScreenshotSet.new(self, attributes[:screenshotDisplayType])
        sets.last
      end
    end

    class Name
      include Named
      attr_accessor :locale, :name, :subtitle, :privacy_policy_url

      def update(attributes:)
        change(attributes)
      end
    end

    Info = Struct.new(:state, :names) do
      def get_app_info_localizations(limit:)
        names.dup
      end

      def create_app_info_localization(attributes:)
        names << Name.new(locale: attributes["locale"]).change(attributes)
        names.last
      end
    end

    Version = Struct.new(:version_string, :state, :places) do
      def get_app_store_version_localizations(limit:)
        places.dup
      end

      def create_app_store_version_localization(attributes:)
        places << Page.new(locale: attributes["locale"], sets: []).change(attributes)
        places.last
      end
    end

    class App
      def self.find(bundle)
        new if bundle == "com.example.trail"
      end

      def id
        "1"
      end

      def get_app_store_versions(filter:)
        APPLE[:versions].select { |one| filter[:appVersionState].split(",").include?(one.state) }
      end
    end

    def self.get_app_infos(app_id:)
      Answer.new(APPLE[:infos])
    end

    def self.delete_app_screenshot(app_screenshot_id:)
      CALLS << "delete #{app_screenshot_id}"
      APPLE[:versions].flat_map(&:places).flat_map(&:sets).each { |set| set.app_screenshots.reject! { |one| one.id == app_screenshot_id } }
    end
  end
end

def app_store_connect_api_key(**values)
  raise "without its key" unless File.file?(values[:key_filepath])
end

eval(File.read(File.join(ROOT, "recipes/fastlane/Fastfile"), encoding: "UTF-8"), TOPLEVEL_BINDING, "Fastfile")

# ── how each one is tried ────────────────────────────────────────────────────────────────────────────────────────────

def check(what, good)
  puts "#{good ? 'ok' : 'not ok'} #{what}#{good ? '' : "\n  #{CALLS.inspect}\n  #{SAID.last(4).inspect}"}"
  @bad = true unless good
end

File.write(File.join(BOX, "key"), "x")
FileUtils.mkdir_p(File.join(BOX, "listing"))

# Runs a lane with those changes, and returns what it said when it failed. `texts` are { language => { field => [before, after] } } and
# `pictures` { language => { kind => [before, after, { key => what is in its file }] } }.
def publish(platform, texts: {}, pictures: {}, version: nil, added: [], language: "en")
  FileUtils.rm_rf(File.join(BOX, "listing"))
  root = File.join(BOX, "listing", platform == "android" ? "metadata/android" : "metadata")
  languages = (texts.keys | pictures.keys).map do |language|
    (texts[language] || {}).each do |field, (_, after)|
      FileUtils.mkdir_p(File.join(root, language))
      File.write(File.join(root, language, "#{field}.txt"), after)
    end
    lists = (pictures[language] || {}).to_h do |kind, (before, after, files)|
      keep = before.inject(0) { |count, key| key == after[count] ? count + 1 : count }
      named = (files || {}).to_h do |key, text|
        name = "pictures/#{language}/#{kind}/#{after.index(key)}.png"
        FileUtils.mkdir_p(File.dirname(File.join(BOX, "listing", name)))
        File.write(File.join(BOX, "listing", name), text)
        [key, name]
      end
      [kind, { "before" => before, "after" => after, "keep" => platform == "android" ? keep : 0, "files" => named }]
    end
    { "language" => language, "added" => added.include?(language), "texts" => (texts[language] || {}).transform_values(&:first), "pictures" => lists }
  end
  FileUtils.mkdir_p(File.join(BOX, "listing"))
  File.write(File.join(BOX, "listing/changes.json"), JSON.generate("app" => "com.example.trail", "version" => version, "notes" => [], "languages" => languages))
  @settings = { "language" => language, "listing" => File.join(BOX, "listing"), "result" => File.join(BOX, "result.json"), "google" => { "key" => File.join(BOX, "key") }, "apple" => { "keyId" => "A", "issuerId" => "B", "key" => File.join(BOX, "key") } }
  @listing_changes = nil
  CALLS.clear
  SAID.clear
  LANES.fetch(platform == "android" ? "android google_play_listing" : "ios app_store_listing").call({ settings: "" })
  nil
rescue StandardError => e
  e.message
end

def print_of(text)
  Digest::SHA256.hexdigest(text)
end

def sum_of(text)
  Digest::MD5.hexdigest(text)
end

A, B, C, D = %w[a b c d].map { |text| print_of(text) }
def google!(more = {})
  GOOGLE.replace(JSON.parse(JSON.generate(
    "texts" => { "en-US" => { "title" => "Trail", "short_description" => "Maps", "full_description" => "Walk.\r\nFar.", "video" => "https://youtu.be/x" }, "es-419" => { "title" => "Trail", "short_description" => "Mapas", "full_description" => "Camina." } },
    "pictures" => { "en-US phoneScreenshots" => [A, B, C], "es-419 phoneScreenshots" => [C, A], "en-US icon" => [D] }
  )).merge(more))
end

google!
trouble = publish("android", texts: { "en-US" => { "title" => ["Trail", "Trail: maps"] } })
check("a text of Google Play goes alone: what is around it stays", trouble.nil? && GOOGLE["texts"]["en-US"] == { "title" => "Trail: maps", "short_description" => "Maps", "full_description" => "Walk.\r\nFar.", "video" => "https://youtu.be/x" } && GOOGLE["texts"]["es-419"]["short_description"] == "Mapas" && CALLS == ["save en-US", "commit ERROR_IF_IN_REVIEW"])
check("what came of it is left in both languages", JSON.parse(File.read(File.join(BOX, "result.json")))["summary"].keys == %w[en es])
check("and it says so by its steps", SAID.include?("── Looking at Google Play") && SAID.include?("── Texts") && SAID.include?("── Publishing") && SAID.none?("── Screenshots"))

google!
trouble = publish("android", texts: { "en-US" => { "full_description" => ["Walk.\nFar.", "Walk more."] } })
check("a line break of another system isn't a change of somebody", trouble.nil? && GOOGLE["texts"]["en-US"]["full_description"] == "Walk more.")

google!
trouble = publish("android", texts: { "es-419" => { "title" => ["Trail", "Trail: mapas"] }, "en-US" => { "title" => ["Path", "Trail: maps"] } })
check("what somebody changed in the store meanwhile isn't written over", trouble.to_s.include?("title of en-US") && GOOGLE["texts"]["es-419"]["title"] == "Trail" && CALLS == ["abort"])

google!
new = print_of("new")
trouble = publish("android", pictures: { "en-US" => { "phoneScreenshots" => [[A, B, C], [B, new, A], { new => "new", A => "a" }] } })
check("the pictures end up in the order of the list, and only the ones that have to go up do", trouble.nil? && GOOGLE["pictures"]["en-US phoneScreenshots"] == [B, new, A] && CALLS == ["delete phoneScreenshots", "delete phoneScreenshots", "upload phoneScreenshots", "upload phoneScreenshots", "commit ERROR_IF_IN_REVIEW"])
check("the ones of another language stay, and the texts aren't saved", GOOGLE["pictures"]["es-419 phoneScreenshots"] == [C, A] && CALLS.none? { |call| call.start_with?("save") })

google!
trouble = publish("android", pictures: { "en-US" => { "phoneScreenshots" => [[A, B, C], [], {}], "icon" => [[D], [new], { new => "new" }] } })
check("a kind of device can end up with none, and an icon takes the place of the other", trouble.nil? && GOOGLE["pictures"]["en-US phoneScreenshots"] == [] && GOOGLE["pictures"]["en-US icon"] == [new] && CALLS.none?("delete icon"))

google!
trouble = publish("android", texts: { "fr-FR" => { "title" => ["", "Sentier"], "short_description" => ["", "Cartes"], "full_description" => ["", "Marcher."] } }, pictures: { "fr-FR" => { "phoneScreenshots" => [[], [new], { new => "new" }] } }, added: ["fr-FR"])
check("a new language goes with its texts and its pictures", trouble.nil? && GOOGLE["texts"]["fr-FR"]["title"] == "Sentier" && GOOGLE["pictures"]["fr-FR phoneScreenshots"] == [new])

google!
bad = print_of("wrong")
trouble = publish("android", texts: { "en-US" => { "title" => ["Trail", "Trail: maps"] } }, pictures: { "en-US" => { "phoneScreenshots" => [[A, B, C], [A, B, C, bad], { bad => "wrong" }] } })
check("when Google turns a picture down, nothing goes out", trouble.to_s.include?("the picture is wrong") && GOOGLE["texts"]["en-US"]["title"] == "Trail" && CALLS.last == "abort")

google!("reviewing" => true)
trouble = publish("android", texts: { "en-US" => { "title" => ["Trail", "Trail: maps"] } })
check("what Google is reviewing isn't taken out of its review", trouble.to_s.include?("is reviewing other changes") && GOOGLE["texts"]["en-US"]["title"] == "Trail")
google!("by_hand" => true)
trouble = publish("android", texts: { "en-US" => { "title" => ["Trail", "Trail: maps"] } })
check("when it has to be sent for review by hand, it says it", trouble.nil? && GOOGLE["texts"]["en-US"]["title"] == "Trail: maps" && SAID.last.include?("send it for review yourself"))
google!("closed" => true)
check("without the permission, it says which one it needs", publish("android", texts: { "en-US" => { "title" => ["Trail", "Trail: maps"] } }).to_s.include?("Manage store presence"))

google!("closed" => true)
check("and it is called like in Play Console: support.google.com/googleplay/android-developer/answer/9844686?hl=es-419", publish("android", texts: { "en-US" => { "title" => ["Trail", "Trail: maps"] } }, language: "es").to_s.include?("«Administrar la presencia en Play Store»"))

# https://github.com/fastlane/fastlane/issues/29551
google!("declares" => "This release includes the com.google.android.gms.permission.AD_ID permission but your declaration on Play Console says your app doesn't use advertising ID. You must update your advertising ID declaration.")
trouble = publish("android", texts: { "en-US" => { "title" => ["Trail", "Trail: maps"] } })
check("a permission of the app isn't one of the account", trouble.to_s.include?("advertising ID") && !trouble.to_s.include?("Manage store presence"))
# «Managed publishing holds back the vast majority of changes», and «Store listing changes» are among its examples:
# https://support.google.com/googleplay/android-developer/answer/9859654
google!
publish("android", texts: { "en-US" => { "title" => ["Trail", "Trail: maps"] } })
check("it says that Google reviews it before anybody sees it", SAID.last == "Google Play has it, and people see it once it is reviewed: it can take a few hours, or up to 7 days" && SAID.any? { |line| line.include?("With managed publishing on, it also waits for you") })
google!("late" => true)
trouble = publish("android", texts: { "en-US" => { "title" => ["Trail", "Trail: maps"] } })
check("what did go out isn't told as a failure when its answer gets lost", trouble.nil? && GOOGLE["texts"]["en-US"]["title"] == "Trail: maps" && SAID.last.start_with?("Google Play has it"))

KIND = "APP_IPHONE_67".freeze
W, X, Y = %w[w x y].map { |text| sum_of(text) }
def apple!(state: "PREPARE_FOR_SUBMISSION")
  shots = ->(place, *prints) { place.sets = [Spaceship::ConnectAPI::AppScreenshotSet.new(place, KIND, prints.each_with_index.map { |print, i| Spaceship::ConnectAPI::Shot.new("#{place.locale}-#{i}", "z#{9 - i}.png", print) })] }
  page = ->(locale) { Spaceship::ConnectAPI::Page.new(locale: locale, description: "Walk.", keywords: "map,walk", promotional_text: "New!", support_url: "https://example.com") }
  name = ->(locale) { Spaceship::ConnectAPI::Name.new(locale: locale, name: "Trail", subtitle: "Maps") }
  live = [page.call("en-US"), page.call("es-MX")]
  open = [page.call("en-US"), page.call("es-MX")]
  [*live, *open].each { |place| shots.call(place, W, X, nil) }
  APPLE.replace(
    versions: [Spaceship::ConnectAPI::Version.new("2.3.0", "READY_FOR_DISTRIBUTION", live), Spaceship::ConnectAPI::Version.new("2.4.0", state, open)],
    infos: [Spaceship::ConnectAPI::Info.new("READY_FOR_DISTRIBUTION", [name.call("en-US")]), Spaceship::ConnectAPI::Info.new("PREPARE_FOR_SUBMISSION", [name.call("en-US"), name.call("es-MX")])]
  )
end
def page_of(version, language)
  APPLE[:versions].find { |one| one.version_string == version }.places.find { |one| one.locale == language }
end

def prints_of(language, version = "2.4.0")
  page_of(version, language).sets.find { |one| one.screenshot_display_type == KIND }&.app_screenshots.to_a.map { |one| one.source_file_checksum || one.id }
end
next_one = { "name" => "2.4.0", "open" => "all" }

apple!
trouble = publish("ios", version: next_one, texts: { "es-MX" => { "description" => ["Walk.", "Camina."], "promotional_text" => ["New!", ""], "subtitle" => ["Maps", "Mapas"] } })
page = page_of("2.4.0", "es-MX")
check("the texts of the App Store go where each one is, and an empty one takes it out", trouble.nil? && [page.description, page.promotional_text, page.keywords] == ["Camina.", nil, "map,walk"] && APPLE[:infos].last.names.last.subtitle == "Mapas" && CALLS == ["page es-MX: description promotionalText", "name es-MX: subtitle"])
check("the version for sale and the other language stay as they were", page_of("2.3.0", "es-MX").description == "Walk." && page_of("2.4.0", "en-US").description == "Walk." && SAID.last.include?("version 2.4.0"))

apple!
trouble = publish("ios", version: { "name" => "2.3.0", "open" => "always" }, texts: { "en-US" => { "promotional_text" => ["New!", "Summer trails"] } })
check("without a version that can be edited, the promotional text goes to the one for sale", trouble.nil? && page_of("2.3.0", "en-US").promotional_text == "Summer trails" && page_of("2.4.0", "en-US").promotional_text == "New!")

apple!(state: "IN_REVIEW")
trouble = publish("ios", version: next_one, texts: { "en-US" => { "description" => ["Walk.", "Run."] } })
check("a version that is no longer open isn't touched", trouble.to_s.include?("Version 2.4.0 of the App Store can no longer be changed") && CALLS.empty?)

apple!
APPLE[:closed] = "The API key in use does not allow this request"
check("without the right role, it says which one the key needs", publish("ios", version: next_one, texts: { "en-US" => { "description" => ["Walk.", "Run."] } }).to_s.include?("App Manager"))

apple!
APPLE[:closed] = "Team ID: 'AB12CD34EF' is not associated with an active membership. To check your teams membership status, sign in your account on the developer website."
trouble = publish("ios", version: next_one, texts: { "en-US" => { "description" => ["Walk.", "Run."] } })
check("a membership that ended isn't a role that is missing", trouble.to_s.start_with?("The membership of that team in the Apple Developer Program isn't active") && !trouble.to_s.include?("App Manager"))

# The name is of the whole app, so another system that is being reviewed closes it. Its states are the ones of AppInfo.
apple!
APPLE[:infos].last.state = "IN_REVIEW"
APPLE[:locked] = APPLE[:infos].last.names
trouble = publish("ios", version: next_one, texts: { "en-US" => { "description" => ["Walk.", "Run."], "subtitle" => ["Maps", "Trails"] } })
check("when the name can't change now, it is known before the first change", trouble.to_s.include?("none of another system of this app in review. Nothing was published.") && page_of("2.4.0", "en-US").description == "Walk." && CALLS.empty?)
trouble = publish("ios", version: next_one, texts: { "en-US" => { "description" => ["Walk.", "Run."] } })
check("and what isn't of the name goes out all the same", trouble.nil? && page_of("2.4.0", "en-US").description == "Run.")

apple!
trouble = publish("ios", version: next_one, texts: { "en-US" => { "description" => ["Walk.", "Run."] }, "es-MX" => { "description" => ["Walk.", "Camina \u{1F97E}"] } })
check("what the App Store doesn't take in a text is said with its language, and not with an error of fastlane", trouble.to_s.start_with?("App Store Connect didn't take the text in es-MX. It says: An attribute value has invalid characters. ") && trouble.to_s.end_with?("Change it, and launch this again."))

apple!
page_of("2.4.0", "es-MX").keywords = "other"
trouble = publish("ios", version: next_one, texts: { "en-US" => { "description" => ["Walk.", "Run."] }, "es-MX" => { "keywords" => ["map,walk", "mapa"] } })
check("and what somebody changed there meanwhile stops it before the first change", trouble.to_s.include?("keywords of es-MX") && CALLS.empty?)

apple!
trouble = publish("ios", version: next_one, pictures: { "en-US" => { KIND => [[W, X, "id:en-US-2"], [Y, "id:en-US-2", W], { Y => "y" }] } })
check("the screenshots end up like the list: one more, one less, and in another order", trouble.nil? && prints_of("en-US") == [Y, "en-US-2", W] && CALLS == ["upload 0.png", "delete en-US-1", "reorder en-US #{KIND}"])
check("the ones of the other language keep their order, whatever they are called", prints_of("es-MX") == [W, X, "es-MX-2"])

apple!
trouble = publish("ios", version: next_one, pictures: { "en-US" => { KIND => [[W, X, "id:en-US-2"], [W, sum_of("wrong")], { sum_of("wrong") => "wrong" }] } })
check("when Apple turns one down, what was there is still there", trouble.to_s.include?("IMAGE_INCORRECT_DIMENSIONS. What there was stays as it was.") && prints_of("en-US") == [W, X, "en-US-2"])

apple!
page_of("2.4.0", "en-US").sets.first.app_screenshots = 10.times.map { |i| Spaceship::ConnectAPI::Shot.new("s#{i}", "s#{i}.png", sum_of("s#{i}")) }
all = 10.times.map { |i| sum_of("s#{i}") }
trouble = publish("ios", version: next_one, pictures: { "en-US" => { KIND => [all, [*all.drop(2), Y], { Y => "y" }] } })
check("with ten of them there is only room for the new one after taking one out", trouble.nil? && prints_of("en-US") == [*all.drop(2), Y] && CALLS == ["delete s0", "upload 8.png", "delete s1"])

apple!
page_of("2.4.0", "en-US").sets.first.app_screenshots = 10.times.map { |i| Spaceship::ConnectAPI::Shot.new("s#{i}", "s#{i}.png", sum_of("s#{i}")) }
files = [*9.times.map { |i| "new #{i}" }, "wrong"].to_h { |text| [sum_of(text), text] }
trouble = publish("ios", version: next_one, pictures: { "en-US" => { KIND => [all, files.keys, files] } })
check("with ten of them, one that Apple turns down doesn't leave that device without any", trouble.to_s.include?("IMAGE_INCORRECT_DIMENSIONS. There was no room for it next to the ones of before, so one of those is gone, and the rest stay.") && prints_of("en-US") == files.keys.first(9))
files = ["wrong", *9.times.map { |i| "new #{i}" }].to_h { |text| [sum_of(text), text] }
apple!
page_of("2.4.0", "en-US").sets.first.app_screenshots = 10.times.map { |i| Spaceship::ConnectAPI::Shot.new("s#{i}", "s#{i}.png", sum_of("s#{i}")) }
publish("ios", version: next_one, pictures: { "en-US" => { KIND => [all, files.keys, files] } })
check("and when it is the first one, only one of before is gone", prints_of("en-US") == all.drop(1))

apple!
page_of("2.4.0", "en-US").sets.first.app_screenshots = 8.times.map { |i| Spaceship::ConnectAPI::Shot.new("s#{i}", "s#{i}.png", sum_of("s#{i}")) }
eight, four = 8.times.map { |i| sum_of("s#{i}") }, 4.times.map { |i| "new #{i}" }.to_h { |text| [sum_of(text), text] }
trouble = publish("ios", version: next_one, pictures: { "en-US" => { KIND => [eight, [*four.keys, *eight.drop(4)], four] } })
check("the ones that fit go up together, and the rest one by one", trouble.nil? && prints_of("en-US") == [*four.keys, *eight.drop(4)] && CALLS == ["upload 0.png", "upload 1.png", "delete s0", "upload 2.png", "delete s1", "upload 3.png", "delete s2", "delete s3", "reorder en-US #{KIND}"])

# deliver leaves some of them there twice, up to filling the ten: https://github.com/fastlane/fastlane/issues/30159
apple!
page_of("2.4.0", "en-US").sets.first.app_screenshots = [W, W, X].each_with_index.map { |print, i| Spaceship::ConnectAPI::Shot.new("s#{i}", "s#{i}.png", print) }
trouble = publish("ios", version: next_one, pictures: { "en-US" => { KIND => [[W, W, X], [W, X], {}] } })
check("one that is there twice can stay only once", trouble.nil? && prints_of("en-US") == [W, X])

# With another system in the same app, its name can be in a language that this version doesn't have.
apple!
APPLE[:infos].last.names << Spaceship::ConnectAPI::Name.new(locale: "fr-FR", name: "Sentier")
trouble = publish("ios", version: next_one, pictures: { "fr-FR" => { KIND => [[], [Y], { Y => "y" }] } })
check("a language that only the name has gets its screenshots", trouble.nil? && prints_of("fr-FR") == [Y])

apple!
trouble = publish("ios", version: next_one, pictures: { "en-US" => { KIND => [[W, X, "id:en-US-2"], [], {}], "APP_IPAD_PRO_3GEN_129" => [[], [Y], { Y => "y" }] } })
check("a kind of device can end up with none, and another one begin", trouble.nil? && page_of("2.4.0", "en-US").sets.map(&:screenshot_display_type) == ["APP_IPAD_PRO_3GEN_129"])

apple!
trouble = publish("ios", version: next_one, texts: { "fr-FR" => { "name" => ["", "Sentier"], "description" => ["", "Marcher."], "keywords" => ["", "carte"], "support_url" => ["", "https://example.com/fr"] } }, pictures: { "fr-FR" => { KIND => [[], [Y], { Y => "y" }] } }, added: ["fr-FR"])
check("a new language goes to the version and to the app", trouble.nil? && page_of("2.4.0", "fr-FR").support_url == "https://example.com/fr" && APPLE[:infos].last.names.last.name == "Sentier" && prints_of("fr-FR") == [Y] && APPLE[:infos].first.names.length == 1)

exit(@bad ? 1 : 0)

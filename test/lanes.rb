# The lanes that take a version to everyone, and the one that registers an iPhone. The real recipes/fastlane/Fastfile, with
# stand-ins for Google Play and App Store Connect that remember what they are told and say no where the real ones do.
# lanes.test.mjs runs it.
require "fileutils"
require "json"
require "time"
require "tmpdir"

ROOT = File.expand_path("..", __dir__)
BOX = File.realpath(Dir.mktmpdir("fg-lanes-"))
at_exit { FileUtils.rm_rf(BOX) }

class Stopped < StandardError; end

module UI
  SAID = []

  %i[success important message].each { |name| define_singleton_method(name) { |text| SAID << text } }

  def self.user_error!(text)
    raise Stopped, text
  end
end

# ── what fastlane brings ────────────────────────────────────────────────────────────────────────────────────────────────

LANES = {}

def opt_out_usage; end

def skip_docs; end
def import(*); end

def desc(*); end

def platform(name)
  @platform = name
  yield
end

def lane(name, &work)
  LANES["#{@platform} #{name}"] = work
end

# Nobody waits here: it is only noted.
WAITED = []
def sleep(seconds)
  WAITED << seconds
end

module FastlaneCore
  module Configuration
    def self.create(_, values)
      values
    end
  end
end

# ── Google Play ─────────────────────────────────────────────────────────────────────────────────────────────────────────

module AndroidPublisher
  Track = Struct.new(:track, :releases, keyword_init: true)
  TrackRelease = Struct.new(:name, :status, :version_codes, :user_fraction, :release_notes, keyword_init: true)
  LocalizedText = Struct.new(:language, :text, keyword_init: true)
end

# What is in each track, what it says no to, and what was committed.
PLAY = { tracks: {}, no: {}, commits: [], drafts: 0 }

# How Google says no: its words are in the body, and the message only has what kind of no it is.
class GoogleError < StandardError
  attr_reader :body

  def initialize(words, reason = nil)
    super("Invalid request")
    @body = JSON.generate("error" => { "code" => 400, "message" => words, "details" => reason && [{ "@type" => "type.googleapis.com/google.rpc.ErrorInfo", "reason" => reason }] }.compact)
  end
end

module Supply
  class << self
    attr_accessor :config
  end

  module Options
    Option = Struct.new(:key)
    KEYS = %i[package_name json_key track rescue_changes_not_sent_for_review changes_not_sent_for_review]

    def self.available_options
      KEYS.map { |key| Option.new(key) }
    end
  end

  # The client of Google, as it comes in its gem.
  class Service
    def initialize(owner)
      @owner = owner
    end

    def get_edit_detail(_, edit)
      raise "forbidden" if PLAY[:private_details] || edit != @owner.current_edit.id
      Struct.new(:default_language).new("es-419")
    end

    # Without being told otherwise, what it is reviewing comes out of its review, and everything starts again from the end of
    # the line: https://developers.google.com/android-publisher/api-ref/rest/v3/edits/commit
    def commit_edit(package, edit, changes_in_review_behavior: nil, changes_not_sent_for_review: nil)
      raise "another draft" unless edit == "draft-of-#{package}"
      raise GoogleError.new("You already have changes in review. Cancel this review or wait for it to complete before you try again.", "CHANGES_ALREADY_IN_REVIEW") if PLAY[:reviewing] && changes_in_review_behavior == "ERROR_IF_IN_REVIEW"
      raise GoogleError, PLAY[:no][:commit] if PLAY[:no][:commit]
      raise GoogleError, PLAY[:no][:draft] if PLAY[:no][:draft] && @owner.draft["production"].any? { |one| one.status == "draft" }
      raise GoogleError, "Changes cannot be sent for review automatically. Please set the query parameter changesNotSentForReview to true. Once committed, the changes in this edit can be sent for review from the Google Play Console UI." if PLAY[:rejected] && !changes_not_sent_for_review
      PLAY[:tracks] = @owner.draft
      PLAY[:commits] << (changes_not_sent_for_review ? :by_hand : :sent)
      PLAY[:starts_again] = true if PLAY[:reviewing]
      PLAY[:drafts] -= 1
      # When the first answer gets lost on the way it is sent again, and the second one is this.
      raise GoogleError, "This edit has already been successfully committed, please create a new Edit." if PLAY[:late]
    end

    # How it has each release of a track: { 57 => "IN_REVIEW" }.
    def list_application_track_releases(parent)
      track = parent[%r{\Aapplications/com\.example\.trail/tracks/(.+)\z}, 1] || raise("that isn't how it is asked for: #{parent}")
      raise GoogleError, "Internal error encountered." if PLAY[:silent]
      summaries = (PLAY.dig(:reviews, track) || {}).map { |code, state| Summary.new("#{code} (2.3.0)", "RELEASE_LIFECYCLE_STATE_#{state}", [Artifact.new(code)]) }
      Struct.new(:releases).new(summaries.any? ? summaries : nil)
    end
    Summary = Struct.new(:release_name, :release_lifecycle_state, :active_artifacts)
    Artifact = Struct.new(:version_code)
  end

  # One from before 2026: it can't be asked for any of that.
  class OldService < Service
    undef_method :list_application_track_releases

    def commit_edit(package, edit, changes_not_sent_for_review: nil)
      super(package, edit, changes_not_sent_for_review: changes_not_sent_for_review)
    end
  end

  class Client
    attr_accessor :current_edit, :current_package_name
    attr_reader :draft

    def self.make_from_config
      new
    end

    def client
      @client ||= (PLAY[:old] ? OldService : Service).new(self)
    end

    def begin_edit(package_name:)
      raise "You currently have an active edit" if @current_edit
      no(:enter)
      PLAY[:drafts] += 1
      @current_edit, @current_package_name = Struct.new(:id).new("draft-of-#{package_name}"), package_name
      @draft = Marshal.load(Marshal.dump(PLAY[:tracks]))
    end

    def abort_current_edit
      raise "no active edit" unless @current_edit
      PLAY[:drafts] -= 1
      @current_edit = nil
    end

    def tracks(*names)
      @draft.map { |name, releases| AndroidPublisher::Track.new(track: name, releases: releases) }.select { |track| names.empty? || names.include?(track.track) }
    end

    # Every bundle that Google has of the app, whatever track it is in.
    def aab_version_codes
      @draft.values.flatten.flat_map(&:version_codes).map(&:to_i)
    end

    def apks_version_codes
      raise Stopped, "Google Api Error: Invalid request - The caller does not have permission"
    end

    def listings
      [Struct.new(:language).new("de-DE")]
    end

    # As Google does: the releases that come take the place of the ones that there were, and the last one that everyone has
    # stays under them. What isn't named, like a draft of somebody, goes away.
    def update_track(name, track)
      no(:update)
      track.releases.each do |release|
        raise "Google Api Error: Invalid request - HALTED release must have fraction" if release.status == "halted" && release.user_fraction.nil?
        raise "Google Api Error: Invalid request - only for staged releases" if release.status == "completed" && release.user_fraction
      end
      whole, named = track.releases.count { |one| one.status == "completed" }, track.releases.map(&:version_codes)
      raise "Google Api Error: Invalid request - Only one completed release is allowed." if whole > 1
      under = @draft.fetch(name, []).select { |one| whole.zero? && one.status == "completed" && !named.include?(one.version_codes) }
      @draft[name] = [*track.releases, *under]
    end

    # What Supply does by itself: it says nothing of a review that it takes something out of, nor of what Google only keeps.
    def commit_current_edit!
      client.commit_edit(current_package_name, current_edit.id)
    rescue GoogleError => e
      raise unless e.body.include?("changesNotSentForReview to true")
      client.commit_edit(current_package_name, current_edit.id, changes_not_sent_for_review: true)
    ensure
      @current_edit = nil
    end

    private

    def no(moment)
      raise PLAY[:no][moment] if PLAY[:no][moment]
    end
  end
end

FORBIDDEN = "Google Api Error: forbidden: The caller does not have permission - The caller does not have permission"

def out(code, version, status = "completed", part = nil, notes: nil)
  AndroidPublisher::TrackRelease.new(name: version && "#{version} (#{code})", status: status, version_codes: [code.to_s], user_fraction: part, release_notes: notes&.map { |language, text| AndroidPublisher::LocalizedText.new(language: language, text: text) })
end

# ── App Store Connect ───────────────────────────────────────────────────────────────────────────────────────────────────

APPLE = {}

def ago(hours)
  (Time.now - (hours * 3600)).iso8601
end

module Spaceship
  class UnexpectedResponse < StandardError; end

  class AccessForbiddenError < StandardError; end

  class UnauthorizedAccessError < StandardError; end

  class ProgramLicenseAgreementUpdated < StandardError; end

  class InternalServerError < StandardError; end

  # What Spaceship says of anything that goes wrong with a language, whatever Apple answered.
  class AppStoreLocalizationError < StandardError
    def initialize(locale, error)
      super("An exception has occurred for locale: #{locale}.\nError: #{error}")
    end
  end

  class ConnectAPI
    PreRelease = Struct.new(:version, :platform)

    class Build
      attr_reader :id, :version, :pre_release_version, :processing_state, :uploaded_date, :uses_non_exempt_encryption, :expired, :only_team

      def initialize(number, version, state: "VALID", hours: 48, encryption: false, platform: "IOS", expired: false, only_team: false)
        @only_team = only_team
        @id, @version, @processing_state, @uploaded_date, @uses_non_exempt_encryption, @expired = "build-#{number}", number.to_s, state, ago(hours), encryption, expired
        @pre_release_version = PreRelease.new(version, platform)
      end
    end

    class Localization
      attr_reader :locale, :whats_new

      def initialize(locale, whats_new = nil)
        @locale, @whats_new = locale, whats_new
      end

      # The App Store turns down emojis, and accents apart from their letter: 409 ENTITY_ERROR.ATTRIBUTE.INVALID.INVALID_CHARACTERS,
      # https://github.com/fastlane/fastlane/issues/16988 and /pull/30904. For TestFlight, pilot takes the emojis out.
      def update(attributes:)
        raise AppStoreLocalizationError.new(locale, APPLE[:no_text]) if APPLE[:no_text]
        odd = attributes.fetch(:whatsNew)[/\p{Emoji_Presentation}|\p{Mn}/]
        raise AppStoreLocalizationError.new(locale, "An attribute value has invalid characters. - What's New in This Version can't contain the following character(s): #{odd}.") if odd
        @whats_new = attributes.fetch(:whatsNew)
      end
    end

    class PhasedRelease
      attr_reader :phased_release_state, :current_day_number

      def initialize(version, state, day)
        @version, @phased_release_state, @current_day_number = version, state, day
      end

      def pause; change("PAUSED", %w[ACTIVE]); end

      def resume; change("ACTIVE", %w[PAUSED]); end

      def complete; change("COMPLETE", %w[ACTIVE PAUSED]); end

      def delete!
        @version.phased = nil
      end

      private

      def change(state, from)
        raise UnexpectedResponse, "from #{@phased_release_state} it can't go to #{state}" unless from.include?(@phased_release_state)
        @phased_release_state = state
      end
    end

    class AppStoreVersion
      attr_accessor :phased, :state
      attr_reader :id, :version_string, :release_type, :earliest_release_date, :build, :get_app_store_version_localizations

      def initialize(version, state = "PREPARE_FOR_SUBMISSION", build: nil, type: "AFTER_APPROVAL", notes: nil, languages: %w[en-US es-MX], phased: nil, date: nil)
        @id, @version_string, @state, @build, @release_type, @earliest_release_date = "version-#{version}", version, state, build, type, date
        @get_app_store_version_localizations = languages.map { |locale| Localization.new(locale, notes) }
        @phased = PhasedRelease.new(self, *phased) if phased
      end

      def self.get(app_store_version_id:)
        APPLE[:versions].find { |one| one.id == app_store_version_id }
      end

      def app_version_state
        APPLE[:old] ? nil : @state
      end

      # The names of before, which the fastlane of before asks for.
      def app_store_state
        { "READY_FOR_DISTRIBUTION" => "READY_FOR_SALE", "PROCESSING_FOR_DISTRIBUTION" => "PROCESSING_FOR_APP_STORE" }.fetch(@state, @state)
      end

      def update(attributes:)
        frozen!
        @version_string = attributes[:versionString] if attributes.key?(:versionString)
        @release_type = attributes[:releaseType] if attributes.key?(:releaseType)
        @earliest_release_date = attributes[:earliestReleaseDate] if attributes.key?(:earliestReleaseDate)
      end

      def select_build(build_id:)
        frozen!
        chosen = APPLE[:builds].find { |one| one.id == build_id }
        raise UnexpectedResponse, "The specified pre-release build could not be added." if chosen&.only_team
        @build = chosen
      end

      def fetch_app_store_version_phased_release
        phased || raise("No data")
      end

      def create_app_store_version_phased_release(attributes:)
        @phased = PhasedRelease.new(self, attributes.fetch(:phasedReleaseState), nil)
      end

      def create_app_store_version_release_request
        raise UnexpectedResponse, "it isn't waiting" unless @state == "PENDING_DEVELOPER_RELEASE"
        @state = "PROCESSING_FOR_DISTRIBUTION"
        # Spaceship asks again after a 500 or a 504, and by then it is already going.
        raise UnexpectedResponse, "The request cannot be fulfilled because of the state of another resource." if APPLE[:late]
      end

      private

      def frozen!
        raise UnexpectedResponse, "in #{@state} it can't change" unless %w[PREPARE_FOR_SUBMISSION DEVELOPER_REJECTED REJECTED METADATA_REJECTED INVALID_BINARY].include?(@state)
      end
    end

    Item = Struct.new(:id, :state, :app_store_version)

    class ReviewSubmission
      attr_accessor :state, :items
      attr_reader :id

      def initialize(state, *items)
        @id, @state, @items = "review-#{object_id}", state, items
      end
    end

    class ReviewSubmissionItem
      def self.all(review_submission_id:, includes:)
        raise "which version it is has to be asked for" unless includes == "appStoreVersion"
        APPLE[:reviews].find { |one| one.id == review_submission_id }.items
      end
    end

    class Device
      attr_reader :name, :udid, :status

      def initialize(name, udid, status = "ENABLED")
        @name, @udid, @status = name, udid, status
      end

      def self.all
        APPLE[:devices]
      end

      def self.create(name:, platform:, udid:)
        raise "for iOS" unless platform == "IOS"
        raise APPLE[:no_device] if APPLE[:no_device]
        raise UnexpectedResponse, APPLE[:full] if APPLE[:full]
        new(name, udid, APPLE.fetch(:status, "ENABLED")).tap { |one| APPLE[:devices] << one }
      end
    end

    class App
      attr_reader :id, :bundle_id

      def initialize(bundle_id)
        @id, @bundle_id = "app-1", bundle_id
      end

      def self.find(bundle_id)
        raise APPLE[:no] if APPLE[:no]
        APPLE[:bundle] == bundle_id ? new(bundle_id) : nil
      end

      def get_builds(filter:, includes:, sort:, limit:)
        raise "the newest first, with their version" unless sort == "-uploadedDate" && includes == "preReleaseVersion" && limit <= 200
        APPLE[:builds].reject { |one| (filter[:expired] == false && one.expired) || (filter[:buildAudienceType] == "APP_STORE_ELIGIBLE" && one.only_team) }.sort_by(&:uploaded_date).reverse
      end

      def get_app_store_versions(filter:, includes:)
        raise "of iOS, with their build" unless filter == { platform: "IOS" } && includes == "build"
        APPLE[:versions].dup
      end

      def get_review_submissions(filter:)
        APPLE[:reviews].select { |one| filter[:state].split(",").include?(one.state) }
      end

      # Only one with a version can be open at a time.
      def create_review_submission(platform:)
        raise UnexpectedResponse, "There is another reviewSubmissions still in progress" if platform != "IOS" || APPLE[:reviews].any? { |one| one.items.any?(&:app_store_version) && one.state != "COMPLETE" }
        ReviewSubmission.new("READY_FOR_REVIEW").tap { |one| APPLE[:reviews] << one }
      end
    end

    Models = Struct.new(:to_models)

    def self.post_app_store_version(app_id:, attributes:)
      raise UnexpectedResponse, "You cannot create a new version of the App in the current state" if app_id != "app-1" || APPLE[:versions].any? { |one| one.state != "READY_FOR_DISTRIBUTION" }
      Models.new([AppStoreVersion.new(attributes.fetch(:versionString), type: attributes.fetch(:releaseType), languages: %w[en-US es-MX]).tap { |one| APPLE[:versions] << one }])
    end

    def self.client
      Struct.new(:tunes_request_client).new(Requests)
    end

    Answer = Struct.new(:status, :body)

    # What the lanes ask without the words of Spaceship, as it goes by the wire.
    module Requests
      ASKED = []

      def self.request(method)
        asked = Class.new do
          attr_accessor :body
          attr_reader :address, :headers

          def initialize
            @headers = {}
          end

          def url(address)
            @address = address
          end
        end.new
        yield asked
        path = asked.address.delete_prefix("https://api.appstoreconnect.apple.com/v1/")
        raise "that isn't the whole address" if path == asked.address
        return Answer.new(200, { "data" => uploads(path) }) if method == :get
        ASKED << "#{method} #{path[/\A\w+/]}"
        body = asked.body && JSON.parse(asked.body)["data"]
        kind, id = path.split("/")
        return add(body) if method == :post && kind == "reviewSubmissionItems"
        return submit(id, body) if method == :patch && kind == "reviewSubmissions"
        review = APPLE[:reviews].find { |one| one.items.any? { |item| item.id == id } }
        item = review.items.find { |one| one.id == id }
        if method == :delete
          item.state = "REMOVED" # Apple goes on answering with it, and with its version.
          item.app_store_version.state = "PREPARE_FOR_SUBMISSION"
          return Answer.new(204, "")
        end
        item.state = "READY_FOR_REVIEW" if method == :patch && body["attributes"] == { "resolved" => true }
        Answer.new(200, {})
      end

      # The ones of this app that aren't a build yet, the newest first.
      def self.uploads(path)
        raise "that isn't how they are asked for: #{path}" unless path.start_with?("apps/app-1/buildUploads?") && path.include?("filter[state]=PROCESSING,FAILED") && path.include?("sort=-uploadedDate")
        APPLE[:uploads].map { |version, build, state, at, why| { "type" => "buildUploads", "attributes" => { "cfBundleShortVersionString" => version, "cfBundleVersion" => build, "uploadedDate" => at, "state" => { "state" => state, "errors" => [{ "code" => "90683", "description" => why }].select { |one| one["description"] } } } } }
      end

      def self.add(body)
        to, version = %w[reviewSubmission appStoreVersion].map { |name| body.dig("relationships", name, "data", "id") }
        missing = APPLE[:missing].is_a?(Array) ? APPLE[:missing].shift : APPLE[:missing]
        if missing
          return Answer.new(409, { "errors" => [{ "status" => "409", "code" => "STATE_ERROR.ENTITY_STATE_INVALID", "title" => "appStoreVersions with id '#{version}' is not in valid state.", "detail" => "This resource cannot be reviewed, please check associated errors to see why.", "meta" => { "associatedErrors" => missing } }] })
        end
        draft = AppStoreVersion.get(app_store_version_id: version)
        draft.state = "READY_FOR_REVIEW"
        APPLE[:reviews].find { |one| one.id == to }.items << Item.new("item-#{version}", "READY_FOR_REVIEW", draft)
        Answer.new(201, {})
      end

      def self.submit(id, body)
        review = APPLE[:reviews].find { |one| one.id == id }
        inside = review.items.reject { |item| item.state == "REMOVED" }
        return Answer.new(409, { "errors" => [{ "title" => "nothing in it is ready" }] }) unless body["attributes"] == { "submitted" => true } && inside.any? && inside.all? { |item| item.state == "READY_FOR_REVIEW" }
        review.state = "WAITING_FOR_REVIEW"
        inside.each { |item| item.app_store_version.state = "WAITING_FOR_REVIEW" }
        Answer.new(200, {})
      end
    end
  end
end

def app_store_connect_api_key(key_id:, issuer_id:, key_filepath:)
  { key_id: key_id, issuer_id: issuer_id, key: File.read(key_filepath) }
end

READ = []
def check_app_store_metadata(**options)
  raise "precheck: it fell" if APPLE[:precheck_falls]
  READ << options
end

$LOADED_FEATURES << "supply.rb"
eval(File.read(File.join(ROOT, "recipes/fastlane/Fastfile"), encoding: "UTF-8"), TOPLEVEL_BINDING, File.join(ROOT, "recipes/fastlane/Fastfile"))

# ── trying them ─────────────────────────────────────────────────────────────────────────────────────────────────────────

File.write(File.join(BOX, "key"), "{}")

# What a lane says when it stops, or the sentence that it leaves for the panel. Both have to be there in Spanish too.
def run(name, options = {}, more = {})
  said = %w[en es].map do |language|
    result = File.join(BOX, "result.json")
    FileUtils.rm_f(result)
    UI::SAID.clear
    @result = nil
    @ios_bundle = nil
    # The second time it starts from the same stores as the first one.
    language == "en" ? @before = Marshal.dump([PLAY, APPLE]) : [PLAY, APPLE].zip(Marshal.load(@before)) { |now, before| now.replace(before) }
    @settings = { "language" => language, "result" => result, "output" => BOX, "kind" => "expo", "androidPackage" => "com.example.trail", "iosBundle" => "com.example.trail", "lastAndroid" => 57, "lastIos" => 61, "google" => { "key" => File.join(BOX, "key") }, "apple" => { "keyId" => "K", "issuerId" => "I", "key" => File.join(BOX, "key") } }.merge(more.transform_keys(&:to_s))
    text =
      begin
        LANES.fetch(name).call(options)
        @result = JSON.parse(File.read(result))
        @result["summary"].fetch(language)
      rescue Stopped => e
        "stopped: #{e.message}"
      rescue RuntimeError, NoMethodError, Spaceship::AppStoreLocalizationError => e
        # Nobody explains it: the panel says that it doesn't know why.
        "it fell: #{e.message}"
      end
    [text, UI::SAID.dup]
  end
  @spanish, @lines = said[1][0], said[0][1]
  said[0][0]
end

def check(what, good)
  puts "#{good ? 'ok' : 'not ok'} #{what}"
  puts "  it said: #{@last}\n  y dijo: #{@spanish}" unless good
  @bad = true unless good
end

# Whether it ended with this sentence, in both languages.
def says(what, english, spanish)
  check(what, english === @last && spanish === @spanish)
end

def now(track)
  PLAY[:tracks].fetch(track, []).map { |one| [code_of(one), one.status, one.user_fraction] }
end

# ── Google Play: to production ──────────────────────────────────────────────────────────────────────────────────────────

def play(tracks, **more)
  PLAY.replace({ tracks: tracks, no: {}, commits: [], drafts: 0 }.merge(more))
end

def produce(**options)
  @last = run("android google_play_production", { from: "internal", rollout: "10" }.merge(options))
end

play({ "internal" => [out(57, "2.3.0", notes: { "es-419" => "Rutas sin conexión", "en-US" => "Offline trails" })], "production" => [out(55, "2.2.0")] })
produce
says("the version of the testers goes out to a part of the people", "2.3.0 (57) goes out to 10% of the people who have the app, as soon as Google reviews it", "La 2.3.0 (57) le llega al 10% de la gente que tiene la app en cuanto Google la revise")
check("and the one that everyone has stays under it", now("production") == [[57, "inProgress", 0.1], [55, "completed", nil]])
check("with the notes that it already had", PLAY[:tracks]["production"].first.release_notes.map(&:text) == ["Rutas sin conexión", "Offline trails"])
check("nothing is built, so there is no number for the next build", @result.keys == ["summary"])
check("no draft is left open", PLAY[:drafts].zero? && PLAY[:commits] == [:sent])

play({ "internal" => [out(57, "2.3.0", notes: { "es-419" => "De prueba", "en-US" => "Offline trails" })], "production" => [out(55, "2.2.0")] })
produce(rollout: "100", notes: "Para todos")
says("or to everyone", "2.3.0 (57) goes out to everyone on Google Play, as soon as Google reviews it", "La 2.3.0 (57) les llega a todos en Google Play en cuanto Google la revise")
check("complete, without a fraction", now("production") == [[57, "completed", nil]])
check("what is written takes the place of the notes, only in the language of the listing", PLAY[:tracks]["production"].first.release_notes.to_h { |one| [one.language, one.text] } == { "es-419" => "Para todos", "en-US" => "Offline trails" })
play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, private_details: true)
produce(notes: "Hello")
check("an account that doesn't see the details takes the first listing", PLAY[:tracks]["production"].first.release_notes.map(&:language) == ["de-DE"])

play({ "alpha" => [out(60, "2.4.0", "inProgress", 0.5), out(58, "2.3.1"), out(56, "2.2.1", "draft")], "production" => [out(55, "2.2.0")] })
produce(from: "alpha")
check("from another track it takes the newest one that all of its testers have", now("production").first == [58, "inProgress", 0.1])

[[{}, "an empty track"], [{ "internal" => [out(58, "2.4.0", "draft")] }, "one with only a draft"]].each do |internal, what|
  play({ "production" => [out(55, "2.2.0")] }.merge(internal))
  produce
  says("#{what} says so", /\Astopped: Internal testing doesn't have a version that all of its testers can get\. Publish one there first/, /\Astopped: La prueba interna no tiene una versión que ya puedan bajar todos sus testers/)
  check("and changes nothing", PLAY[:commits].empty? && PLAY[:drafts].zero?)
end

{
  [out(57, "2.3.0")] => [/is already in production, for everyone/, /ya está en producción, para todos/],
  [out(57, "2.3.0", "inProgress", 0.25), out(55, "2.2.0")] => [/is already going out in production, to 25%\. To change that, use 'Staged release/, /ya está saliendo en producción, al 25%\. Para cambiarlo, usa «Lanzamiento en etapas/],
  [out(57, "2.3.0", "halted", 0.125), out(55, "2.2.0")] => [/is in production, stopped at 12\.5%/, /está en producción, detenida en el 12\.5%/],
  [out(60, "2.4.0")] => [/Production already has 2\.4\.0 \(60\), which is newer than 2\.3\.0 \(57\)/, /Producción ya tiene la 2\.4\.0 \(60\), que es más nueva que la 2\.3\.0 \(57\)/]
}.each do |production, (english, spanish)|
  play({ "internal" => [out(57, "2.3.0")], "production" => production })
  before = now("production")
  produce
  says("production already has it, or a newer one: #{before.first.join(' ')}", english, spanish)
  check("and it stays as it was", now("production") == before && PLAY[:commits].empty?)
end

play({ "internal" => [out(57, "2.3.0")], "production" => [out(56, "2.2.1", "inProgress", 0.25), out(55, "2.2.0")] })
produce(rollout: "50")
check("it takes the place of the one that was going out little by little", now("production") == [[57, "inProgress", 0.5], [55, "completed", nil]])
check("and says it", @lines.any? { |line| line.include?("2.2.1 (56) was going out little by little, to 25%. 2.3.0 (57) takes its place") })

play({ "internal" => [out(57, "2.3.0")], "production" => [out(58, "2.4.0", "draft")] })
produce
says("the first one in production can't go little by little", /would be the first version in production, and Google only lets an update go out little by little/, /sería la primera versión en producción/)
produce(rollout: "100")
check("and it goes to everyone", now("production") == [[57, "completed", nil], [58, "draft", nil]])

play({ "internal" => [out(57, nil)], "production" => [out(55, "2.2.0")] })
PLAY[:tracks]["internal"].first.name = "57 (2.3.0)"
produce
check("the version goes first, however Play Console called it", @last.start_with?("2.3.0 (57) "))

play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, no: { update: FORBIDDEN })
produce
says("without the permission for production it says which one it is, and where", /In Play Console → Users and permissions → its email → App permissions, turn on 'Release to production, exclude devices, and use Play App Signing'/, /Usuarios y permisos → su correo → Permisos de la app, activa «Lanzar a producción, excluir dispositivos y usar la firma de apps de Play»/)
check("and nothing is left half way", PLAY[:drafts].zero? && now("production") == [[55, "completed", nil]])
play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, no: { commit: "The caller does not have permission" })
produce
check("also when Google only says it at the end", @last.include?("Release to production, exclude devices"))
play({}, no: { enter: FORBIDDEN })
produce
says("without any access it is the invitation that is missing", /doesn't let that account into com\.example\.trail\. Invite its email/, /no deja entrar a com\.example\.trail/)
check("and the permission is called like in Play Console: support.google.com/googleplay/android-developer/answer/9844686?hl=es-419", @spanish.include?("«Lanzar apps para segmentos de prueba»"))
play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, no: { commit: "Only releases with status draft may be created on draft app." })
produce
says("an app that is a draft is finished in Play Console", /is still a draft in Google Play/, /todavía es un borrador en Google Play/)

play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, rejected: true)
produce
says("when Google doesn't send it to review, it doesn't say that it goes out", /is saved in Google Play, and it goes out when you send it to review: Play Console → Publishing overview/, /quedó guardada en Google Play, y sale cuando la mandes a revisión/)
check("and it is saved", PLAY[:commits] == [:by_hand] && now("production").first == [57, "inProgress", 0.1])

# Without being told otherwise, a commit «will cancel the changes in review and then send all the changes for publishing».
play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, reviewing: true)
produce
says("what Google is reviewing isn't taken out of its review", /\Astopped: Google Play is reviewing something of this app, and this would take it out .* Nothing was changed: .* Play Console → Publishing overview\.\z/, /\Astopped: Google Play está revisando algo de esta app, .* No se cambió nada: .* Descripción general de la publicación\.\z/)
check("so nothing changes, and no draft is left open", !PLAY[:starts_again] && PLAY[:commits].empty? && PLAY[:drafts].zero? && now("production") == [[55, "completed", nil]])
play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, reviewing: true, old: true)
produce
check("a client of Google from before that question goes as always", now("production").first == [57, "inProgress", 0.1])

{
  "NOT_APPROVED" => [/2\.3\.0 \(57\) was turned down by Google\. Look at why in Play Console → Publishing overview\. It can go to production once its testers have it\.\z/, /La 2\.3\.0 \(57\) la rechazó Google\. Mira por qué/],
  "IN_REVIEW" => [/2\.3\.0 \(57\) is being reviewed by Google\./, /La 2\.3\.0 \(57\) la está revisando Google\./],
  "NOT_SENT_FOR_REVIEW" => [/is saved, and waits for somebody to send it to review/, /está guardada, y espera a que alguien la mande a revisión/],
  "APPROVED_NOT_PUBLISHED" => [/is approved, and waits for somebody to publish it/, /está aprobada, y espera a que alguien la publique/]
}.each do |state, (english, spanish)|
  play({ "alpha" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, reviews: { "alpha" => { 57 => state } })
  produce(from: "alpha")
  says("what its testers don't have yet doesn't go to everyone: #{state}", english, spanish)
  check("and nothing changes with #{state}", PLAY[:commits].empty?)
end
play({ "internal" => [out(57, "2.3.0")], "production" => [out(57, "2.3.0"), out(55, "2.2.0")] }, reviews: { "production" => { 57 => "NOT_APPROVED", 55 => "PUBLISHED" } })
produce
says("one that Google turned down in production isn't told as one that everyone has", /is already in production, and it was turned down by Google\. Look at why/, /ya está en producción, y la rechazó Google\. Mira por qué/)
play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, silent: true)
produce
check("when Google doesn't say how it has them, nothing is guessed", now("production").first == [57, "inProgress", 0.1])
play({ "internal" => [out(57, "2.3.0")], "production" => [out(58, "2.4.0", "draft"), out(55, "2.2.0")] })
produce
check("a draft of another version that was ready in production is still there", now("production") == [[57, "inProgress", 0.1], [58, "draft", nil], [55, "completed", nil]])
play({ "internal" => [out(57, "2.3.0")], "production" => [out(57, "2.3.0", "draft"), out(55, "2.2.0")] })
produce
check("and a draft of the same one is no longer needed", now("production") == [[57, "inProgress", 0.1], [55, "completed", nil]])

# What Google really answers about what an app declares, from the issues of fastlane: 29551, 29512 and 19642.
[
  "This release includes the com.google.android.gms.permission.AD_ID permission but your declaration on Play Console says your app doesn't use advertising ID. You must update your advertising ID declaration.",
  "All developers requesting access to the photo and video permissions are required to tell Google Play about the core functionality of their app",
  "Release artifacts require permissions that are missing from permission declaration."
].each do |words|
  play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, no: { commit: words })
  produce
  check("a permission of the app isn't one of the account: «#{words[0, 60]}…»", !@last.include?("doesn't let that account") && @last.include?(words[0, 40]))
end

play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] }, late: true)
produce
check("one that did go out isn't told as a failure when its answer gets lost", now("production").first == [57, "inProgress", 0.1] && @last.start_with?("2.3.0 (57) goes out to 10%"))

# https://developers.google.com/android-publisher/tracks calls it like that, and the path takes both.
play({ "qa" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] })
produce
check("internal testing can also be called «qa»", now("production").first == [57, "inProgress", 0.1])

play({ "internal" => [out(57, "2.3.0")], "production" => [out(55, "2.2.0")] })
[{ from: "production" }, { rollout: "101" }, { rollout: "0" }, { rollout: "12.5" }, { notes: "x" * 501 }].each do |wrong|
  produce(**wrong)
  check("#{wrong.keys.first} is looked at before asking anybody", @last.start_with?("stopped: ") && PLAY[:commits].empty?)
end

produce(rollout: "20")
check("which parts there are to choose from isn't decided here", now("production").first == [57, "inProgress", 0.2])

# The yes of a person goes with the version that they had in front.
def with_goes(version, build)
  { goes: { "version" => version, "build" => build } }
end

play({ "internal" => [out(58, "2.4.0")], "production" => [out(55, "2.2.0")] })
@last = run("android google_play_production", { from: "internal", rollout: "10" }, with_goes("2.3.0", 57))
says("another one doesn't go in the place of the one that somebody said yes to", "stopped: The yes was for 2.3.0 (57), and now the one that would go is 2.4.0 (58). Nothing was changed: look at it, and launch this again.", "stopped: El sí era para la 2.3.0 (57), y ahora la que saldría es la 2.4.0 (58). No se cambió nada: mírala, y lanza esto otra vez.")
check("and nothing changed", PLAY[:commits].empty? && PLAY[:drafts].zero?)
@last = run("android google_play_production", { from: "internal", rollout: "10" }, with_goes("2.4.0", 58))
check("the one that they had in front does", now("production").first == [58, "inProgress", 0.1])
[nil, "Spring 1.0"].each do |name|
  play({ "internal" => [out(58, "2.4.0")], "production" => [out(55, "2.2.0")] })
  PLAY[:tracks]["internal"].first.name = name
  @last = run("android google_play_production", { from: "internal", rollout: "10" }, with_goes("2.4.0", 58))
  check("also when somebody gave it another name in Play Console, which its number tells: #{name.inspect}", now("production").first == [58, "inProgress", 0.1])
end

# ── Google Play: the staged release ─────────────────────────────────────────────────────────────────────────────────────

def stage(to, *production)
  play({ "production" => production })
  @last = run("android google_play_rollout", { to: to })
end

stage("50", out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0"))
says("a staged release grows", "2.3.0 (57) now reaches 50% of the people who have the app", "La 2.3.0 (57) ya le llega al 50% de la gente que tiene la app")
check("with its new part", now("production") == [[57, "inProgress", 0.5], [55, "completed", nil]] && @result.keys == ["summary"])
stage("100", out(57, "2.3.0", "inProgress", 0.5), out(55, "2.2.0"))
says("until it reaches everyone", "2.3.0 (57) now reaches everyone who has the app", "La 2.3.0 (57) ya les llega a todos los que tienen la app")
check("and it ends there", now("production") == [[57, "completed", nil]])
stage("halt", out(57, "2.3.0", "inProgress", 0.25), out(55, "2.2.0"))
says("it can be stopped", /is stopped at 25%: nobody else gets it, and whoever has it keeps it/, /quedó detenida en el 25%/)
check("with the part that it had, which Google asks for", now("production").first == [57, "halted", 0.25])
stage("25", out(57, "2.3.0", "halted", 0.25), out(55, "2.2.0"))
check("and it goes on from there", now("production").first == [57, "inProgress", 0.25] && @last.include?("now reaches 25%"))
stage("halt", out(57, "2.3.0", "halted", 0.25), out(55, "2.2.0"))
check("stopping it twice changes nothing, and ends well", @last.include?("was already stopped at 25%") && PLAY[:commits].empty?)
stage("50", out(57, "2.3.0", "inProgress", 0.5), out(55, "2.2.0"))
check("nor asking for what it already has", @last.include?("already reaches 50%") && PLAY[:commits].empty?)
stage("10", out(57, "2.3.0", "inProgress", 0.5), out(55, "2.2.0"))
says("it never goes back", /already got to 50%, and it can only grow/, /ya llegó al 50%, y solo puede crecer/)
check("so nothing changes", PLAY[:commits].empty?)
stage("10", out(57, "2.3.0", "halted", 0.5), out(55, "2.2.0"))
check("nor does one that was stopped, which doesn't have to be stopped again", @last.end_with?("whoever has it keeps it.") && @spanish.end_with?("quien la tiene la conserva."))
stage("25", out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0"))
check("with managed publishing it also waits for a click there, and it says so", @lines.any? { |line| line.include?("With managed publishing on, it also waits for you") })
stage("100", out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0"))
check("except to everyone, which Google lets out right away", @lines.none? { |line| line.include?("managed publishing") })
play({ "production" => [out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0")] }, reviewing: true)
@last = run("android google_play_rollout", { to: "50" })
check("while Google is reviewing, raising it doesn't start that again", @last.start_with?("stopped: Google Play is reviewing something of this app") && !PLAY[:starts_again] && now("production").first == [57, "inProgress", 0.1])
@last = run("android google_play_rollout", { to: "halt" })
says("stopping it doesn't wait for that, and says what it did to the review", "2.3.0 (57) is stopped at 10%: nobody else gets it, and whoever has it keeps it. Google was reviewing something else of this app, and that starts again from the beginning", "La 2.3.0 (57) quedó detenida en el 10%: no le llega a nadie más, y quien la tiene la conserva. Google estaba revisando algo más de esta app, y eso empieza otra vez desde el principio")
check("and it is stopped", now("production").first == [57, "halted", 0.1] && PLAY[:starts_again])
play({ "production" => [out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0")] }, reviewing: true, old: true)
@last = run("android google_play_rollout", { to: "halt" })
check("with a client that can't tell, it says that it may have been", @last.end_with?("If Google was reviewing something else of this app, that starts again"))
play({ "production" => [out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0")] }, rejected: true)
@last = run("android google_play_rollout", { to: "halt" })
says("nor is it told as stopped when Google waits for somebody to send that", "2.3.0 (57) isn't stopped yet, and it still reaches 10%: Google Play saved it, and waits for you to send it to review. Play Console → Publishing overview", "La 2.3.0 (57) todavía no está detenida, y le sigue llegando al 10%: Google Play lo guardó, y espera a que lo mandes a revisión. Play Console → Descripción general de la publicación")
play({ "production" => [out(58, "2.4.0", "draft"), out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0")] })
@last = run("android google_play_rollout", { to: "halt" })
check("the draft of another one stays when it is stopped", now("production") == [[57, "halted", 0.1], [58, "draft", nil], [55, "completed", nil]])
play({ "production" => [out(58, "2.4.0", "draft"), out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0")] }, no: { draft: "Release notes for language es-419 are too long." })
@last = run("android google_play_rollout", { to: "halt" })
check("and if Google doesn't take it with that draft, stopping it goes first, and it is said", now("production") == [[57, "halted", 0.1], [55, "completed", nil]] && @lines.any? { |line| line.include?("that draft isn't there any more: 2.4.0 (58)") })
play({ "production" => [out(58, "2.4.0", "draft"), out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0")] }, no: { draft: "Release notes for language es-419 are too long." })
@last = run("android google_play_rollout", { to: "50" })
check("to more people it doesn't go like that: nobody loses a draft for it", @last.include?("Release notes for language es-419 are too long") && now("production").first == [58, "draft", nil])
stage("halt", out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0"))
check("nothing is said of a review when there was none, and it can also wait in managed publishing", @last.end_with?("whoever has it keeps it") && @lines.any? { |line| line.include?("With managed publishing on, it also waits for you") })
%w[IN_REVIEW NOT_APPROVED NOT_SENT_FOR_REVIEW APPROVED_NOT_PUBLISHED].each do |state|
  play({ "production" => [out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0")] }, reviews: { "production" => { 57 => state } })
  @last = run("android google_play_rollout", { to: "50" })
  check("one that isn't out yet doesn't go to more people: #{state}", @last.start_with?("stopped: 2.3.0 (57) ") && @last.end_with?("It can't go to more people until it is out.") && PLAY[:commits].empty?)
  @last = run("android google_play_rollout", { to: "halt" })
  check("but it can be stopped: #{state}", now("production").first == [57, "halted", 0.1])
end
play({ "production" => [out(58, "2.4.0", "inProgress", 0.1), out(55, "2.2.0")] })
@last = run("android google_play_rollout", { to: "50" }, with_goes("2.3.0", 57))
check("nor does another one than the one that somebody said yes to", @last.include?("The yes was for 2.3.0 (57), and now the one that would go is 2.4.0 (58)") && PLAY[:commits].empty?)
# «You can resume a halted release to any percentage of users»: https://support.google.com/googleplay/android-developer/answer/16285429
stage("10", out(57, "2.3.0", "halted"), out(55, "2.2.0"))
check("one that everyone had when it was stopped can come back little by little", now("production").first == [57, "inProgress", 0.1])
# «updateTrack — which replaces the track's releases wholesale»: TrackManager.kt of gradle-play-publisher, that sends them all.
stage("50", out(58, "2.4.0", "draft"), out(57, "2.3.0", "inProgress", 0.1), out(55, "2.2.0"))
check("the draft that somebody left ready in production is still there after raising another one", now("production") == [[57, "inProgress", 0.5], [58, "draft", nil], [55, "completed", nil]])
stage("50", out(58, "2.3.1"), out(57, "2.3.0", "halted", 0.25))
says("one that was stopped before a newer one that everyone has is over", /it has 2\.3\.1 \(58\), for everyone/, /tiene la 2\.3\.1 \(58\), para todos/)
stage("50", out(55, "2.2.0"))
says("without one it says what there is", "stopped: Nothing is going out little by little in production: it has 2.2.0 (55), for everyone.", "stopped: Nada está saliendo poco a poco en producción: tiene la 2.2.0 (55), para todos.")
stage("50")
check("also when there is nothing", @last.end_with?("in production: it is empty."))

# ── App Store: to review ────────────────────────────────────────────────────────────────────────────────────────────────

B = Spaceship::ConnectAPI::Build
V = Spaceship::ConnectAPI::AppStoreVersion
R = Spaceship::ConnectAPI::ReviewSubmission
I = Spaceship::ConnectAPI::Item

def store(builds: [B.new(61, "2.3.0")], versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION")], **more)
  APPLE.replace({ bundle: "com.example.trail", builds: builds, versions: versions, reviews: [], uploads: [], devices: [] }.merge(more))
  READ.clear
  Spaceship::ConnectAPI::Requests::ASKED.clear
end

def review(**options)
  kind = options.delete(:kind)
  @last = run("ios app_store_review", { release: "auto", notes: "Offline trails" }.merge(options), kind ? { kind: kind } : {})
end

def sent
  APPLE[:versions].find { |one| one.state == "WAITING_FOR_REVIEW" }
end

# Nothing of the App Store was touched.
def untouched?
  !sent && Spaceship::ConnectAPI::Requests::ASKED.empty? && APPLE[:versions].none? { |one| one.build&.version == "61" && one.state != "READY_FOR_DISTRIBUTION" }
end

store
review
says("the newest build of TestFlight goes to review", "2.3.0 (61) is waiting for Apple's review, and reaches everyone as soon as they approve it", "La 2.3.0 (61) espera la revisión de Apple, y les llega a todos en cuanto la aprueben")
check("in a version that is made for it", sent.version_string == "2.3.0" && sent.build.version == "61" && sent.release_type == "AFTER_APPROVAL" && sent.phased.nil?)
check("with what's new in every language of the listing", sent.get_app_store_version_localizations.map { |one| [one.locale, one.whats_new] } == [["en-US", "Offline trails"], ["es-MX", "Offline trails"]])
check("nothing is built, so there is no number for the next build", @result.keys == ["summary"])
check("the listing is read without the purchases, which a key can't see", READ.last[:include_in_app_purchases] == false && READ.last[:default_rule_level] == :warn && READ.last[:api_key][:key_id] == "K")

store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), V.new("2.2.9", build: B.new(58, "2.2.9"), type: "SCHEDULED", date: ago(-90), phased: ["INACTIVE", nil])])
review(release: "manual")
says("it can wait for the person", /and then waits for you to release it\z/, /y después espera a que la lances\z/)
check("the version that was half prepared is used, with its new number", APPLE[:versions].length == 2 && sent.version_string == "2.3.0" && sent.build.version == "61")
check("and it says that it had another one", @lines.any? { |line| line.include?("2.2.9 was being prepared in the App Store: it becomes 2.3.0") })
check("and comes out as it was asked now, and not as before", sent.release_type == "MANUAL" && sent.earliest_release_date.nil? && sent.phased.nil?)
store
review(release: "phased")
says("or go out little by little", /and then goes out little by little, in 7 days\z/, /y después sale poco a poco, en 7 días\z/)
check("which Apple starts when it approves it", sent.phased.phased_release_state == "INACTIVE" && sent.release_type == "AFTER_APPROVAL")
store(old: true, versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION")])
review
check("a fastlane of before, with the names of before, does it too", sent&.build&.version == "61")

store(builds: [B.new(70, "2.10.0", hours: 60), B.new(80, "2.9.0", hours: 30), B.new(69, "2.10.0", hours: 90), B.new(90, "3.0.0", platform: "MAC_OS")], versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION")])
review
check("the newest version is not the last one that went up, nor the one of another system", sent.build.version == "70")
# «You can't submit them for external testing or to customers»: TestFlight Internal Only, from Xcode or Xcode Cloud.
store(builds: [B.new(62, "2.4.0", only_team: true, hours: 1), B.new(61, "2.3.0")])
review
check("a build that is only for the team isn't the one that goes", sent&.build&.version == "61")
store(builds: [B.new(61, "2.3.0", hours: 3000, expired: true)])
review
says("the ones that expired don't count", /TestFlight has no build that can be sent\. Upload one with 'TestFlight'/, /TestFlight no tiene ningún build que se pueda mandar/)

store(builds: [B.new(62, "2.3.0", state: "PROCESSING", hours: 0.1), B.new(61, "2.3.0")])
review
says("while Apple processes the last one, it doesn't send the one before", /Apple is still processing 2\.3\.0 \(62\).+Launch this again when TestFlight has it ready/, /Apple todavía está procesando la 2\.3\.0 \(62\)/)
check("and touches nothing", untouched?)
store(uploads: [["2.4.0", "62", "PROCESSING", ago(0.05)]])
review
check("also when it isn't in the list of builds yet", @last.include?("still processing 2.4.0 (62)") && untouched?)
store(uploads: [["2.3.0", "62", "FAILED", ago(2), "Missing purpose string\n in Info.plist."]])
review
says("one that Apple turned down says why", /Apple didn't take 2\.3\.0 \(62\) when it arrived: Missing purpose string in Info\.plist\. Fix that/, /Apple no aceptó la 2\.3\.0 \(62\) al recibirla: Missing purpose string in Info\.plist\. Arregla eso/)
store(builds: [B.new(62, "2.3.0", state: "INVALID", hours: 80), B.new(63, "2.3.0", state: "PROCESSING", hours: 50), B.new(61, "2.3.0", hours: 100)], uploads: [["2.3.0", "61", "PROCESSING", ago(1)]])
review
check("one of days ago that never got ready doesn't stop it, nor the one that is ready", sent&.build&.version == "61")

{
  "WAITING_FOR_REVIEW" => [/2\.2\.9 is waiting for Apple's review, and there is only one at a time/, /La 2\.2\.9 espera la revisión de Apple, y solo va una a la vez/],
  "IN_REVIEW" => [/is being reviewed by Apple, and there is only one/, /la está revisando Apple, y solo va una/],
  "PENDING_DEVELOPER_RELEASE" => [/waits for you to release it\. Do that with 'App Store release'/, /espera a que la lances\. Hazlo con «Lanzamiento en la App Store»/],
  "PROCESSING_FOR_DISTRIBUTION" => [/on its way to the App Store\. Wait until it is there/, /va camino a la App Store\. Espera a que esté ahí/]
}.each do |state, (english, spanish)|
  store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), V.new("2.2.9", state)])
  review
  says("with another one that is #{state} it stops", english, spanish)
  check("and touches nothing", untouched? || state == "WAITING_FOR_REVIEW" && Spaceship::ConnectAPI::Requests::ASKED.empty?)
end
%w[2.3.0 2.10.0].each do |live|
  store(versions: [V.new(live, "READY_FOR_DISTRIBUTION")])
  review
  says("with #{live} already for sale it says to raise the version", /The App Store already has #{Regexp.escape(live)}, and 2\.3\.0 \(61\) isn't newer\. Raise the version/, /La App Store ya tiene la #{Regexp.escape(live)}/)
end

store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), V.new("2.4.0")])
review
says("a newer version that somebody is preparing doesn't become an older one", /\Astopped: 2\.4\.0 is being prepared in the App Store, and 2\.3\.0 \(61\) is older: it would go with the texts of the other one\. Upload 2\.4\.0 to TestFlight, or change its number/, /\Astopped: En la App Store se está preparando la 2\.4\.0, y la 2\.3\.0 \(61\) es más vieja/)
check("and it stays as it was", APPLE[:versions].last.version_string == "2.4.0" && untouched?)
store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), V.new("2.3")])
review
check("the version takes the number as its build has it written: 2.3 isn't 2.3.0 there", sent&.version_string == "2.3.0" && APPLE[:versions].length == 2)
refused = V.new("2.3.0", "INVALID_BINARY")
store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), refused])
refused.select_build(build_id: APPLE[:builds].first.id)
review
says("a build that Apple didn't take doesn't go again", /\Astopped: Apple didn't take 2\.3\.0 \(61\), and it wouldn't take it now either\. Upload another build/, /\Astopped: Apple no aceptó la 2\.3\.0 \(61\), y ahora tampoco la aceptaría\./)

store(builds: [B.new(62, "2.4.0")])
@last = run("ios app_store_review", { release: "auto", notes: "Offline trails" }, with_goes("2.3.0", 61))
says("another one doesn't go in the place of the one that somebody said yes to", /\Astopped: The yes was for 2\.3\.0 \(61\), and now the one that would go is 2\.4\.0 \(62\)\. Nothing was changed/, /\Astopped: El sí era para la 2\.3\.0 \(61\), y ahora la que saldría es la 2\.4\.0 \(62\)\./)
check("and nothing of the App Store was touched", untouched?)
store
@last = run("ios app_store_review", { release: "auto", notes: "Offline trails" }, with_goes("2.3.0", 61))
check("the one that they had in front does", sent&.build&.version == "61")

store(versions: [V.new("1.0")])
review(notes: "Hello")
check("the first version goes without what's new, and says so", sent&.version_string == "2.3.0" && sent.get_app_store_version_localizations.none?(&:whats_new) && @lines.any? { |line| line.include?("takes no 'What's new'") })
store(versions: [V.new("1.0")])
review(release: "phased")
says("and can't go little by little", /The first version of an app goes out to everyone at once/, /La primera versión de una app les llega a todos a la vez/)

store
review(notes: "Offline trails 🎉")
says("what the App Store doesn't take in what's new is said, in one line", "stopped: The App Store doesn't take emojis in What's new: 🎉. Take them out, and launch this again.", "stopped: La App Store no acepta emojis en las novedades: 🎉. Quítalos, y lanza esto otra vez.")
check("and before there is a version without its text", APPLE[:versions].length == 1)
store
review(notes: "Cami\u0301na sin sen\u0303al")
check("an accent that came apart from its letter, like the ones of a commit, goes with it", sent&.get_app_store_version_localizations&.map(&:whats_new)&.uniq == ["Cam\u00EDna sin se\u00F1al"])

store
review(notes: "")
says("an update has to say what's new", "stopped: Write what's new in 2.3.0: the App Store asks for it in every update.", "stopped: Escribe las novedades de la 2.3.0: la App Store las pide en cada actualización.")
store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), V.new("2.3.0", notes: "Written there")])
review(notes: "")
check("unless it is already written there", sent.get_app_store_version_localizations.map(&:whats_new).uniq == ["Written there"])

store(builds: [B.new(61, "2.3.0", encryption: nil)])
review(kind: "expo")
says("the question about encryption is for the person", /Apple asks whether 2\.3\.0 \(61\) uses encryption.+usesNonExemptEncryption, in ios\.config of app\.json/, /Apple pregunta si la 2\.3\.0 \(61\) usa cifrado/)
check("and nobody answers it for them", untouched?)
review(kind: "xcode")
check("each kind of project has its place to answer it for good", @last.include?("ITSAppUsesNonExemptEncryption, in the Info.plist"))

MISSES = {
  "/v1/appDataUsages/" => [{ "code" => "STATE_ERROR.APP_DATA_USAGES_REQUIRED", "title" => "Answers to what data your app collects and how it's used are needed.", "detail" => "You must have published answers to your app's data usages." }],
  "/v1/appStoreVersionLocalizations/1/placements" => [{ "code" => "STATE_ERROR.SCREENSHOT_REQUIRED.APP_IPHONE_67", "title" => "App screenshot missing (APP_IPHONE_67)." }, { "code" => "STATE_ERROR.SCREENSHOT_REQUIRED.APP_IPAD_PRO_3GEN_129", "title" => "App screenshot missing (APP_IPAD_PRO_3GEN_129)." }],
  "/v1/appStoreReviewDetails/2" => %w[contactEmail contactPhone].map { |name| { "code" => "ENTITY_ERROR.ATTRIBUTE.REQUIRED", "title" => "The provided entity is missing a required attribute", "detail" => "You must provide a value for the attribute '#{name}' with this request" } },
  "/v1/ageRatingDeclarations/3" => [{ "code" => "ENTITY_ERROR.ATTRIBUTE.REQUIRED", "title" => "The provided entity is missing a required attribute", "detail" => "You must provide a value for the attribute 'socialMedia' with this request" }]
}
store(missing: MISSES)
review
says("what Apple misses is told in one sentence, with where it goes",
     "stopped: Apple asks for something else before it takes 2.3.0 (61). In App Store Connect, App Privacy: the answers about the data that the app collects, already published; the page of the version: screenshots (iPhone), screenshots (iPad), the contact for the reviewers; App Information: the age rating (socialMedia). Complete it there, and launch this again.",
     /Apple pide algo más antes de recibir la 2\.3\.0 \(61\)\. En App Store Connect, Privacidad de la app \(App Privacy\): las respuestas sobre los datos/)
check("in one line, which is what the panel takes of a failure", !@last.include?("\n"))
APPLE[:missing] = nil
review
check("and once it is there, the same version goes, in the review that was left open", sent&.build&.version == "61" && APPLE[:reviews].length == 1)
store(missing: { "/v1/somethingNew/4" => [{ "code" => "STATE_ERROR.NEW", "title" => "Something that nobody knew\nyet." }] })
review
says("what isn't known here goes with its own words", /Apple didn't take 2\.3\.0 \(61\)\. It says: Something that nobody knew yet\. Look at it/, /Apple no aceptó la 2\.3\.0 \(61\)\. Dice: Something that nobody knew yet\. Míralo/)

LATER = { "/v1/appStoreVersions/5" => [{ "code" => "STATE_ERROR", "title" => "The request cannot be fulfilled because of the state of another resource.", "detail" => "Version is not ready to be submitted yet, please try again later." }] }
store(missing: [LATER, LATER])
WAITED.clear
review
check("when Apple says to try later, it does", sent&.build&.version == "61" && WAITED.include?(10))
store(missing: LATER)
review
says("but not for ever", /App Store Connect isn't ready to take 2\.3\.0 \(61\) yet\. Wait a few minutes/, /App Store Connect todavía no está listo/)

rejected = V.new("2.2.9", "REJECTED", build: B.new(60, "2.2.9"))
store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), rejected], reviews: [R.new("UNRESOLVED_ISSUES", I.new("item-1", "REJECTED", rejected))])
review
check("one that Apple turned down goes back in the same review, with its new build", sent&.build&.version == "61" && APPLE[:reviews].map(&:state) == ["WAITING_FOR_REVIEW"])
rejected = V.new("2.3.0", "REJECTED")
store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), rejected], reviews: [R.new("UNRESOLVED_ISSUES", I.new("item-1", "REJECTED", rejected), I.new("item-2", "REJECTED", nil))])
review
says("unless something else was turned down with it", /There is a review in App Store Connect with something else in it/, /En App Store Connect hay una revisión con algo más adentro/)

half = V.new("2.3.0", "READY_FOR_REVIEW", build: B.new(60, "2.3.0"))
store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), half], reviews: [R.new("READY_FOR_REVIEW", I.new("item-1", "READY_FOR_REVIEW", half))])
review
check("a review that never left is taken again, with what changed", sent&.build&.version == "61" && APPLE[:reviews].length == 1)
half = V.new("2.3.0", "READY_FOR_REVIEW")
store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), half], reviews: [R.new("READY_FOR_REVIEW", I.new("item-1", "READY_FOR_REVIEW", half), I.new("item-2", "READY_FOR_REVIEW", nil))])
review
check("but nothing goes that nobody asked for", @last.include?("something else in it") && half.state == "READY_FOR_REVIEW")
# «Check every page of review items, ignore removed items»: https://github.com/fastlane/fastlane/pull/30466
store(reviews: [R.new("READY_FOR_REVIEW", I.new("item-2", "REMOVED", nil))])
review
check("what somebody already took out of a review isn't in it any more", sent&.build&.version == "61")
store(reviews: [R.new("UNRESOLVED_ISSUES", I.new("item-1", "REJECTED", nil)), R.new("WAITING_FOR_REVIEW", I.new("item-2", "READY_FOR_REVIEW", nil))])
review
check("the review of a page or an event goes on its own", sent&.build&.version == "61")

store(precheck_falls: true)
review
check("if the listing can't be read, it goes on: Apple reads it anyway", sent && @lines.any? { |line| line.include?("Couldn't read the listing") })

{
  Spaceship::UnauthorizedAccessError => [/Apple doesn't take that key/, /Apple no acepta esa llave/],
  Spaceship::AccessForbiddenError => [/It takes one with the 'App Manager' role/, /Hace falta una con el rol «App Manager»/],
  Spaceship::ProgramLicenseAgreementUpdated => [/Apple has an agreement that somebody has to accept first/, /Apple tiene un acuerdo que alguien debe aceptar/],
  Spaceship::InternalServerError => [/App Store Connect isn't answering well right now/, /App Store Connect no está respondiendo bien ahora mismo/],
  Spaceship::UnexpectedResponse => [/\Astopped: App Store Connect said no: in its own words\u{fffd}\z/, /\Astopped: App Store Connect dijo que no: in its own words\u{fffd}\z/]
}.each do |error, (english, spanish)|
  # As it can come by the wire, when it isn't even a text.
  store(no: error.new("in its\nown\e words\xff.".b))
  review
  says("#{error} says what to do", english, spanish)
end
# As it is written down in spaceship/lib/spaceship/connect_api/api_client.rb.
store(no: Spaceship::AccessForbiddenError.new("This request is forbidden for security reasons - Team ID: 'AB12CD34EF' is not associated with an active membership. To check your teams membership status, sign in your account on the developer website. https://developer.apple.com/account/"))
review
says("a membership that ended isn't a role that is missing", /\Astopped: The membership of that team in the Apple Developer Program isn't active: .* The Account Holder renews it in developer\.apple\.com\/account/, /\Astopped: La membresía de ese equipo en el Apple Developer Program no está activa: .* El titular de la cuenta la renueva/)
{
  "An attribute value has invalid characters. - What's New in This Version can't contain the following character(s): →." => [/\Astopped: App Store Connect didn't take the text in en-US\. It says: An attribute value .* character\(s\): →\. Change it, and launch this again\.\z/, /\Astopped: App Store Connect no aceptó el texto en en-US\. Dice: /],
  "This request is forbidden for security reasons - The API key in use does not allow this request" => [/It takes one with the 'App Manager' role/, /Hace falta una con el rol «App Manager»/],
  "Server error got 500" => [/isn't answering well right now/, /no está respondiendo bien/]
}.each do |words, (english, spanish)|
  store(no_text: words)
  review
  says("what goes wrong with the text of a language says what it was: #{words[0, 40]}…", english, spanish)
end
store(bundle: "com.example.other")
review
says("an app that isn't there is made there", /App Store Connect has no app with the bundle ID com\.example\.trail/, /App Store Connect no tiene ninguna app con el bundle ID/)

# ── App Store: letting it out ───────────────────────────────────────────────────────────────────────────────────────────

def release(what, *versions)
  store(versions: versions)
  @last = run("ios app_store_release", { what: what })
end

def coming(state, day, version = "2.3.0")
  V.new(version, "READY_FOR_DISTRIBUTION", build: B.new(61, version), phased: [state, day])
end

release("release", V.new("2.2.0", "READY_FOR_DISTRIBUTION"), V.new("2.3.0", "PENDING_DEVELOPER_RELEASE", build: B.new(61, "2.3.0")))
says("the version that waits for the person goes out", /\A2\.3\.0 \(61\) is on its way to everyone in the App Store/, /\ALa 2\.3\.0 \(61\) va camino a todos en la App Store/)
check("and it does", APPLE[:versions].last.state == "PROCESSING_FOR_DISTRIBUTION" && @result.keys == ["summary"])
release("release", V.new("2.3.0", "PENDING_DEVELOPER_RELEASE", phased: ["INACTIVE", nil]))
says("or little by little, when that was chosen", /\A2\.3\.0 goes out little by little from now on/, /\ALa 2\.3\.0 sale poco a poco desde ahora/)
release("release", V.new("2.2.0", "READY_FOR_DISTRIBUTION"), V.new("2.3.0", "IN_REVIEW", build: B.new(61, "2.3.0")))
says("with nothing that waits, it says how it is", "stopped: There is no approved version that waits for you. 2.3.0 (61) is being reviewed by Apple.", "stopped: No hay una versión aprobada que te espere. La 2.3.0 (61) la está revisando Apple.")

store(versions: [V.new("2.2.0", "READY_FOR_DISTRIBUTION"), V.new("2.3.0", "PENDING_DEVELOPER_RELEASE", build: B.new(61, "2.3.0"))], late: true)
@last = run("ios app_store_release", { what: "release" })
check("one that is already on its way out isn't told as a no of Apple", APPLE[:versions].last.state == "PROCESSING_FOR_DISTRIBUTION" && @last.start_with?("2.3.0 (61) is on its way"))

release("pause", coming("ACTIVE", 3))
says("one that comes out little by little can be paused", "2.3.0 (61) is paused at 5%: no other phone updates to it by itself", "La 2.3.0 (61) está pausada en el 5%: ningún otro teléfono se actualiza solo a ella")
check("and it is", APPLE[:versions].last.phased.phased_release_state == "PAUSED")
release("pause", coming("PAUSED", 3))
check("twice changes nothing, and ends well", @last.include?("is paused at 5%"))
release("resume", coming("PAUSED", 4))
says("it goes on from where it was", /goes on little by little, and today it reaches 10% of the phones/, /sigue saliendo poco a poco, y hoy le llega al 10% de los teléfonos/)
check("and it does", APPLE[:versions].last.phased.phased_release_state == "ACTIVE")
release("everyone", coming("ACTIVE", 2))
says("or reaches everyone at once", /now reaches everyone, without waiting for the 7 days/, /ya les llega a todos, sin esperar los 7 días/)
check("and it ends there", APPLE[:versions].last.phased.phased_release_state == "COMPLETE")
release("everyone", V.new("2.2.0", "READY_FOR_DISTRIBUTION"), coming("ACTIVE", 2, "2.10.0"), V.new("2.9.0", "READY_FOR_DISTRIBUTION"))
check("it is the newest one that is out", @last.start_with?("2.10.0 (61) "))
[coming("COMPLETE", 7), V.new("2.3.0", "READY_FOR_DISTRIBUTION", build: B.new(61, "2.3.0"))].each do |version|
  release("pause", version)
  says("with nothing little by little, it says how it is", "stopped: Nothing is coming out little by little. 2.3.0 (61) is in the App Store, for everyone.", "stopped: Nada está saliendo poco a poco. La 2.3.0 (61) está en la App Store, para todos.")
end
release("resume")
check("also without any version", @last == "stopped: Nothing is coming out little by little. The App Store has no version of it.")

# ── an iPhone ───────────────────────────────────────────────────────────────────────────────────────────────────────────

D = Spaceship::ConnectAPI::Device
UDID = "00008140-001A2B3C4D5E6F70"

def register(name, udid, **more)
  store(**more)
  @last = run("ios apple_device", {}, device: { "name" => name, "udid" => udid })
end

register("Ana's iPhone", " #{UDID.downcase} ")
says("an iPhone is registered", "Ana's iPhone is registered: the next 'Signed iOS app' can be installed on it", "Ana's iPhone quedó registrado: la próxima «App firmada de iOS» se puede instalar en él")
check("without the spaces of a copy", APPLE[:devices].map { |one| [one.name, one.udid] } == [["Ana's iPhone", UDID.downcase]])
check("and it says how many there can be", @lines.any? { |line| line.include?("Apple allows 100 of each kind a year") })
check("which phone it is doesn't go to the output", @lines.none? { |line| line.upcase.include?(UDID) })
register("Old one", "0123456789abcdef0123456789abcdef01234567")
check("an old one has another kind of number", APPLE[:devices].length == 1)
register("Again", UDID, devices: [D.new("Ana's iPhone", UDID.downcase)])
says("one that was there says so, and ends well", /\AAna's iPhone was already registered/, /\AAna's iPhone ya estaba registrado/)
check("and isn't there twice", APPLE[:devices].length == 1)
register("Again", UDID, devices: [D.new("Ana\u202e's\n\e[31m iPhone", UDID)])
check("a name of the account is only a name", @last == "Ana 's [31m iPhone was already registered: the next 'Signed iOS app' can be installed on it")
register("Again", UDID, devices: [D.new("Ana's iPhone", UDID, "DISABLED")])
says("one that somebody turned off is turned on by a person", /is in your account, but somebody turned it off/, /está en tu cuenta, pero alguien lo desactivó/)
["F2LXK0ABCD12", "BEDFFEDE-4BCA-4E43-827B-C9A17672B62A", "00008140-001A2B3C4D5E6F7", "#{UDID}\n00008140", "UDID"].each do |wrong|
  register("Mine", wrong)
  says("«#{wrong.inspect}» isn't one, and it says where it is", /That isn't a UDID.+press on the line under its name/, /Eso no es un UDID.+presiona la línea debajo de su nombre/)
  check("and Apple isn't asked", APPLE[:devices].empty?)
end
register("", UDID)
check("a name is needed", @last.include?("Say what this iPhone is called"))
register("Mine", UDID, full: "There was a problem.\nYou have already reached the maximum number of registered iPhone devices.")
says("without room for more it says when there will be", /There is no room for more: Apple allows 100 iPhones and 100 iPads a year.+It said: There was a problem\. You have already/, /No caben más/)
register("Mine", UDID, full: "An attribute value is invalid. - Invalid device")
says("another no goes with its own words", "stopped: Apple didn't take it: An attribute value is invalid. - Invalid device", "stopped: Apple no lo aceptó: An attribute value is invalid. - Invalid device")
register("Mine", UDID, status: "PROCESSING")
says("while Apple processes it, it doesn't say that a build can be installed", /\AMine is registered, and Apple is still processing it.+until then no build can be installed on it\z/, /\AMine quedó registrado, y Apple todavía lo está procesando/)
register("Again", UDID, devices: [D.new("Mine", UDID, "INELIGIBLE")])
says("nor of one that it doesn't take", /\AMine was already registered, but Apple says that it is INELIGIBLE: look at it/, /\AMine ya estaba registrado, pero Apple dice que está INELIGIBLE/)
register("Mine", UDID, no_device: Spaceship::AccessForbiddenError.new("This request is forbidden"))
says("adding one takes a key of an administrator", /It takes one with the 'Admin' role/, /Hace falta una con el rol «Admin»/)

# ── the ones that were there leave their sentence too ───────────────────────────────────────────────────────────────────

# ── the page and the lanes choose the same ──────────────────────────────────────────────────────────────────────────────

STEPS = JSON.parse(File.read(File.join(__dir__, "steps.json"), encoding: "UTF-8"))

def said_by(step)
  step["goes"].nil? ? "nothing" : step["goes"].to_s
end

STEPS["google"].each do |step|
  tracks = step["tracks"].transform_values do |releases|
    releases.map do |release|
      codes, status, part = release
      out(codes.split(",").max_by(&:to_i), "2.3.0", status || "completed", part).tap { |one| one.version_codes = codes.split(",") }
    end
  end
  play(tracks, reviews: (step["reviews"] || {}).transform_values { |all| all.transform_keys(&:to_i) }, reviewing: (step["reviews"] || {}).values.any? { |all| all.value?("IN_REVIEW") })
  before = Marshal.load(Marshal.dump(PLAY[:tracks]))
  @last = run("android #{step['step'].tr('-', '_')}", step["given"].transform_keys(&:to_sym))
  moved = PLAY[:commits].empty? ? nil : PLAY[:tracks]["production"].map { |one| code_of(one) if before["production"].to_a.none? { |old| old.version_codes == one.version_codes && old.status == one.status && old.user_fraction == one.user_fraction } }.compact.first
  check("Google Play, #{step['case']}: #{said_by(step)}", moved == step["goes"])
end

STEPS["apple"].each do |step|
  builds = step["builds"].map do |version, number, more|
    more ||= {}
    B.new(number, version, state: more["processing"] || "VALID", hours: more["hours"] || 48, encryption: more["internal"] == "MISSING_EXPORT_COMPLIANCE" ? nil : false, expired: more["expired"] == true, only_team: more["team"] == true)
  end
  versions = step["versions"].map { |version, state, number, phases| V.new(version, state, build: number && (builds.find { |one| one.version == number && one.pre_release_version.version == version } || B.new(number, version)), phased: phases) }
  store(builds: builds, versions: versions, uploads: step["uploads"].to_a.map { |version, number, state, hours| [version, number, state, ago(hours), nil] })
  before = APPLE[:versions].to_h { |one| [one.id, [one.state, one.phased&.phased_release_state]] }
  @last = run("ios #{step['step'].tr('-', '_')}", step["step"] == "app-store-review" ? { notes: "Offline trails", **step["given"].transform_keys(&:to_sym) } : step["given"].transform_keys(&:to_sym))
  moved = APPLE[:versions].find { |one| before[one.id] != [one.state, one.phased&.phased_release_state] && one.state != "PREPARE_FOR_SUBMISSION" }
  check("App Store, #{step['case']}: #{said_by(step)}", (moved && version_title(moved)) == step["goes"])
end

# ── to testers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

def google_play_track_version_codes(package_name:, track:, json_key:)
  raise "forbidden" unless package_name && track && json_key
  { "internal" => [57], "production" => [55] }.fetch(track) { PLAY[:tracks].fetch(track, []).flat_map(&:version_codes) }
end

def build_android(_, code:)
  [{ file: "trail.aab", "package" => "com.example.trail", "versionCode" => code.to_s, "versionName" => "2.3.0" }]
end

UPLOADED = []
# Its steps are the ones of supply/lib/supply/uploader.rb.
def upload_to_play_store(options)
  Supply.config = options
  client = Supply::Client.make_from_config
  client.begin_edit(package_name: options.fetch(:package_name))
  client.update_track(options.fetch(:track), AndroidPublisher::Track.new(track: options[:track], releases: [out(options[:version_name][/\((\d+)\)/, 1], options[:version_name][/\A\S+/], options[:release_status])]))
  options[:validate_only] ? client.abort_current_edit : client.commit_current_edit!
  UPLOADED << options.merge(notes: Dir[File.join(options[:metadata_path], "**/*.txt")].to_h { |file| [file.delete_prefix("#{options[:metadata_path]}/"), File.read(file)] })
end

play({})
@last = run("android google_play", { track: "alpha", notes: "Rutas" }, android: { "root" => "android", "module" => "app" }, folder: BOX)
says("publishing to testers says it too", "2.3.0 (58) is now in closed testing on Google Play", "La 2.3.0 (58) ya está en la prueba cerrada de Google Play")
check("next to the number for the next build", @result["android"] == 58 && @result.keys.sort == %w[android summary])
check("and the notes go in the language of the listing, not in the first one of the alphabet", UPLOADED.last[:notes] == { "es-419/changelogs/58.txt" => "Rutas" })
# A closed test can have a name of its own, and a number is of the whole app: https://support.google.com/googleplay/android-developer/answer/9845334
play({ "friends" => [out(60, "2.3.0")] })
@last = run("android google_play", { track: "internal" }, android: { "root" => "android", "module" => "app" }, folder: BOX)
check("the next number goes after the ones of a closed test with a name of its own", @result["android"] == 61)
play({}, rejected: true)
@last = run("android google_play", { track: "alpha" }, android: { "root" => "android", "module" => "app" }, folder: BOX)
says("when Google keeps it until somebody sends it to review, it doesn't say that the testers have it", /\A2\.3\.0 \(58\) is saved in Google Play, and it goes out when you send it to review/, /\ALa 2\.3\.0 \(58\) quedó guardada en Google Play/)
check("and its number still counts for the next one", @result["android"] == 58 && PLAY[:commits] == [:by_hand])
play({}, reviewing: true)
@last = run("android google_play", { track: "internal" }, android: { "root" => "android", "module" => "app" }, folder: BOX)
says("one for the testers doesn't wait for a review, and says that it starts again", "2.3.0 (58) is now in internal testing on Google Play. Google was reviewing something else of this app, and that starts again from the beginning", "La 2.3.0 (58) ya está en la prueba interna de Google Play. Google estaba revisando algo más de esta app, y eso empieza otra vez desde el principio")
check("and it is there", PLAY[:starts_again] && now("internal").first == [58, "completed", nil])
play({ "internal" => [out(57, "2.3.0")] })
@last = run("android google_play", { track: "internal", validate: true }, android: { "root" => "android", "module" => "app" }, folder: BOX)
check("only to validate it, nothing goes out", PLAY[:commits].empty? && @result == { "android" => 58 })

def native_folder(*); end

def ios_version; "2.3.0"; end

def ios_bundle; "com.example.trail"; end

def latest_testflight_build_number(**); 60; end

def archive(*); "trail.ipa"; end

def get_ipa_info_plist_value(**); "62"; end

def upload_to_testflight(options)
  UPLOADED << options
end

store
@last = run("ios testflight_beta", { notes: "" })
says("and to TestFlight", "2.3.0 (62) is on its way to TestFlight: Apple takes a few minutes to process it", /\ALa 2\.3\.0 \(62\) va camino a TestFlight/)
check("with its number", @result["ios"] == 62 && UPLOADED.last[:ipa] == "trail.ipa" && !UPLOADED.last.key?(:changelog))
store(no: Spaceship::UnauthorizedAccessError.new("401"))
@last = run("ios testflight_beta", {})
check("a key that doesn't work shows up before building", @last.include?("Apple doesn't take that key"))

exit(@bad ? 1 : 0)

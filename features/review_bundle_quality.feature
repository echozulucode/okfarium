@validation
Feature: Review bundle quality
  As a bundle maintainer
  I want to distinguish conformance from issues worth reviewing
  So that I can decide what needs attention

  Scenario: Accept a structurally valid bundle
    Given the bundle conforms to a supported OKF version
    When the maintainer validates it
    Then the review reports a structural pass

  Scenario: Report structural failures at their source
    Given a concept omits required information
    When the maintainer validates the bundle
    Then the review reports a structural failure
    And the finding identifies its source location

  Scenario: Keep a missing reference separate from structural conformance
    Given an otherwise conforming bundle contains an unresolved reference
    When the maintainer validates the bundle
    Then the reference is reported as an advisory
    And the advisory alone does not fail structural validation

  Scenario: Show best-effort findings for an unsupported version
    Given a bundle declares an unsupported version
    When the maintainer requests a review
    Then the report identifies the version as unsupported
    And the report does not claim conformance

  Scenario: Reject a review of different captured content
    Given a supplied snapshot does not match the requested snapshot identity
    When the operator validates it with the CLI
    Then the review refuses to substitute different content

  Scenario: Do not treat an attested computation as something to run
    Given a supported snapshot contains an attested computation contract
    When the maintainer reviews the snapshot
    Then the review reports the contract findings without running the computation


  Scenario: Count every finding when only a part is listed
    Given a bundle has more findings than one report lists
    When the maintainer validates the bundle
    Then the report gives the total for all findings
    And it says that more findings follow

  Scenario: Review a bundle for a chosen date
    Given a page is due for review on a later date
    When the maintainer validates the bundle for that date
    Then the page is reported as stale
    And the finding does not fail structural validation

  @OKF-I010
  Scenario: Hand the issues of a bundle to a maintenance assistant
    Given a bundle has findings and pages that could not be included
    When the maintainer asks for a list of issues to repair
    Then the list names every affected page with its reason and suggested repair
    And the bundle files are unchanged

  @OKF-I011
  Scenario: Read all findings from the command line
    Given a bundle has more findings than one report lists
    When the maintainer asks the command line for the next findings
    Then the remaining findings are listed for the same snapshot

  Scenario: Inspect trust and health without changing the verdict
    Given an author revised a page after human verification
    And only its own links and navigation pages point to it
    When an assistant requests facts and health
    Then the page is unverified and orphaned
    And optional link advice and category thresholds do not affect validation

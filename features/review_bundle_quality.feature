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


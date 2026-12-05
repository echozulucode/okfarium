@planned @mcp
Feature: Portable review and discovery
  As a knowledge maintainer
  I want to use portable review workflows from an assistant
  So that I can recover valuable local workflows without hosting a server

  Scenario: Review an explicit snapshot without selecting a folder
    Given the client supplies an exact snapshot and review date
    When the client requests a structural review
    Then the result is tied to the supplied content and date

  Scenario: Do not approve a bundle on structural evidence alone
    Given a structurally valid snapshot lacks the required review evidence
    When the maintainer asks for a readiness assessment
    Then the assessment identifies missing evidence
    And the assessment does not imply approval

  Scenario: Refresh a selected folder without restarting the client
    Given a local bundle changes after capture
    When the client refreshes the selected bundle
    Then the client receives a new snapshot identity

  Scenario: Follow the evidence from a search result
    Given an exact page match has source evidence from a captured revision
    When the client follows the citation
    Then the evidence is reopened from that snapshot or reported unavailable

  Scenario: Inspect immediate relationships without requesting an entire graph
    Given the client has identified Line Check
    When the client requests relationships around Line Check
    Then the client can distinguish incoming and outgoing links
    And the result identifies the supporting source passages

  Scenario: Find a graph through an ordinary supported client
    Given a supported client requests a graph from a configured bundle
    When the client attempts to discover the generated graph
    Then the exported graph is retrievable without guessing its location

@desktop
Feature: Read concept articles
  As a Desktop reader
  I want to read article content apart from references and markup
  So that I can follow ideas without reading raw source

  Scenario: Read a concept as a formatted article
    Given the library contains Cold Start
    When the reader opens Cold Start
    Then its headings and body are readable as an article
    And its references are available separately

  Scenario: Follow a reference to the cited section
    Given Cold Start links to First reading in Line Check
    When the reader follows that reference
    Then the article opens at First reading

  Scenario: Return to the previous reading position
    Given the reader followed a reference from Cold Start
    When the reader returns to the previous article
    Then Cold Start resumes at the previous reading position

  Scenario: Inspect the source behind an article
    Given the reader is reading Cold Start
    When the reader views the source
    Then the original Markdown is available

  Scenario: Read a page whose reference is missing
    Given a page links to a missing local destination
    When the reader opens the page
    Then the article remains readable
    And the reference is shown as unavailable

  Scenario: Return to the view that opened the article
    Given the reader opened a concept from Full Graph
    When the reader returns to browsing
    Then Full Graph is shown again

  @planned @OKF-I016
  Scenario: Agree on references that omit the file ending
    Given a page links to another page without its file ending
    When the reader follows the link in Desktop
    Then Desktop and the bundle review agree on whether the reference works

  @local_trial @OKF-I029
  Scenario: Read provenance separately from article links
    Given a concept has two source IDs with the same resource and separate authored titles
    And a source describes a population without a directly openable resource
    When the reader opens the concept
    Then each source is individually identified in authored order
    And the source metadata is readable without implying verification
    And only permitted reference destinations can be opened

  @local_trial @OKF-I030
  Scenario: Follow repeated claim citations and inspect evidence
    Given a concept cites two sources using footnote IDs
    And a recognized research-claims extension maps one exact claim marker to its source
    When the reader opens the concept
    Then the article retains the claim wording and shows compact citation badges
    And technical claim details are collapsed by default
    When the reader selects a citation badge
    Then the corresponding source is focused
    And the reader can return to the cited text

  @local_trial @OKF-I030
  Scenario: Keep unresolved attribution and ordinary notes visible
    Given an article has a missing or duplicate source ID and an ordinary footnote
    And its body includes literal footnote syntax inside code and escaped text
    When the reader opens the article
    Then unresolved attribution is indicated without claiming verification
    And the ordinary note remains readable
    And the literal code and escaped text are preserved

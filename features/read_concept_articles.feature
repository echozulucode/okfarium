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

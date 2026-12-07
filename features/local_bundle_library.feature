@desktop
Feature: Local bundle library
  As a Desktop reader
  I want to browse selected bundles without publishing them
  So that I can work with private knowledge offline

  Scenario: Start with an empty library
    Given no bundle is selected
    When the reader opens Desktop
    Then the library explains how to add a local bundle

  Scenario: Add a local bundle
    Given Bench Notes is available on disk
    When the reader adds Bench Notes
    Then its pages are available to browse

  Scenario: Reject a folder without eligible Markdown
    Given a folder has no eligible Markdown pages
    When the reader tries to add it
    Then Desktop explains why the folder cannot be opened as a bundle

  Scenario: Refresh an open bundle explicitly
    Given a page in an open bundle was edited after capture
    When the reader chooses Refresh selected bundle
    Then the refreshed page shows the new content

  Scenario: Restore a manually added bundle
    Given the reader used Add bundle to open Bench Notes
    When the reader restarts Desktop without any startup folders
    Then Bench Notes is restored in the library

  Scenario: Keep the saved list across an application upgrade
    Given Desktop remembers Bench Notes for this user
    When the reader installs a newer Desktop version over the current one
    Then Bench Notes is restored without adding the folder again

  Scenario: Keep a disconnected bundle in the saved list
    Given the reader added a bundle and later disconnected its drive
    When Desktop starts while the folder is unavailable
    Then it marks the saved folder unavailable
    And it offers to forget the folder without changing its files
    When the reader reconnects the drive and restarts Desktop
    Then the saved bundle is restored

  Scenario: Forget a bundle without changing its files
    Given the reader added Bench Notes
    When the reader forgets Bench Notes and restarts Desktop
    Then Bench Notes is not opened automatically
    And its original files are unchanged

  Scenario: Open a folder only for this session
    Given the reader opens a bundle using a command-line startup argument
    When they restart Desktop without that argument
    Then that bundle is not opened automatically

  Scenario: Focus the library on a selected bundle
    Given the library contains Bench Notes and Workshop Notes
    When the reader selects Bench Notes
    Then the library shows only pages from Bench Notes

  Scenario: Find a title while typing a word
    Given the open bundle contains a page titled Animation
    When the reader types anim in library search
    Then Animation appears in the results
    When the reader completes the word animation
    Then Animation remains in the results

  Scenario: Remove the right-clicked bundle with a native menu
    Given Bench Notes is selected and Workshop Notes is also open
    When the reader right-clicks Workshop Notes and chooses Remove from library
    Then Workshop Notes is removed from the saved list
    And Bench Notes remains selected
    And the Workshop Notes files are unchanged

  Scenario: Dismiss a bundle context menu
    Given Bench Notes is open
    When the reader opens its native context menu and dismisses it
    Then Bench Notes remains in the library
    And right-clicking All bundles does not show a generic browser menu

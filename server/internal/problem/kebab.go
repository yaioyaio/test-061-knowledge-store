package problem

import "strings"

// splitKebab는 케밥 케이스를 단어로 나눈다.
func splitKebab(s string) []string {
	return strings.Split(s, "-")
}

// joinWords는 단어를 공백으로 잇는다.
func joinWords(words []string) string {
	return strings.Join(words, " ")
}

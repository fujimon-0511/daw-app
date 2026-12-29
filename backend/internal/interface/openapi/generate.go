// Package openapi は、api/openapi.yaml から作った API の型（リクエスト・返事の形）。
//
// types.gen.go は手で直さない。openapi.yaml を変えたら、backend で go generate ./... を流して作り直す
// （CI で作り直した結果と食い違わないかを確かめる）。
package openapi

//go:generate go tool oapi-codegen -generate types -package openapi -o types.gen.go ../../../../api/openapi.yaml
